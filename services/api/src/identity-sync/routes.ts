import { schema } from '@ogm/db';
import { asc, eq, isNull, ne, or } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { bearerToken, requireOperator, sameSecret } from '../app/internal-auth.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { prodReportKey, recordProdReport, reportForStudio } from '../reports/from-prod.js';
import { IntakeItem, PAGE, storeFromProd, takenByStudio, waitingForStudio } from '../prod-intake/store.js';
import { HandedOver, takeNotices } from '../notify/handover.js';
import { findReport } from '../reports/store.js';
import { notePull } from './age.js';
import { applyIdentitySnapshot, parseSnapshot, readIdentitySnapshot, snapshotCursor } from './snapshot.js';

// Prod answers the pulls with OGM_PROMOTION_TOKEN; the studio's host timer (ops/bin/ogm-sync-identities) asks its own
// API to pull, so the NUC only ever dials out (#3322). After the accounts come the bug reports: prod has no page that
// shows one (#3723), and the play statistics and app errors prod kept (#3738).
export const prefix = '/internal/sync';

const CURSOR_KEY = 'identity_sync:cursor';

function requireStudio(c: Context<ApiBindings>): void {
  const token = c.get('deps').config.promotionToken;
  const given = bearerToken(c);
  if (!token || !given || !sameSecret(given, token)) throw new HttpError(401, 'unauthenticated');
}

const Taken = z.object({ ids: z.array(z.string().min(1).max(64)).max(PAGE) }).strict();

async function askProd({ config }: AppDeps, path: string, body?: unknown): Promise<Record<string, unknown>> {
  if (config.identitySource !== 'prod' || !config.prodApiUrl || !config.promotionToken) {
    throw new HttpError(409, 'identity_source_not_prod');
  }
  const response = await fetch(new URL(`${prefix}/${path}`, config.prodApiUrl), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${config.promotionToken}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new HttpError(502, 'identity_source_failed', `prod answered ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

export default new Hono<ApiBindings>()
  .get('/identities', (c) => {
    requireStudio(c);
    const snapshot = readIdentitySnapshot(c.get('deps').sqlite);
    const cursor = snapshotCursor(snapshot);
    return c.json({ cursor, rows: c.req.query('since') === cursor ? null : snapshot });
  })
  .post('/identities/pull', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const { db, sqlite } = deps;
    const since = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, CURSOR_KEY)).get()?.value ?? '';
    const body = await askProd(deps, `identities?since=${encodeURIComponent(since)}`);
    if (typeof body.cursor !== 'string') throw new HttpError(502, 'identity_source_failed', 'no cursor');
    if (body.rows === null) {
      notePull(db);
      return c.json({ changed: false, cursor: body.cursor });
    }
    let snapshot;
    try {
      snapshot = parseSnapshot(body.rows);
    } catch (error) {
      throw new HttpError(502, 'identity_source_failed', (error as Error).message);
    }
    const cursor = body.cursor;
    const counts = sqlite.transaction(() => {
      const applied = applyIdentitySnapshot(sqlite, snapshot);
      db.insert(schema.appMeta)
        .values({ key: CURSOR_KEY, value: cursor })
        .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: cursor } })
        .run();
      notePull(db);
      return applied;
    })();
    return c.json({ changed: true, cursor, counts });
  })
  .get('/intake', (c) => {
    requireStudio(c);
    return c.json({ items: waitingForStudio(c.get('deps').db) });
  })
  .post('/intake/taken', async (c) => {
    requireStudio(c);
    takenByStudio(c.get('deps').db, (await parseBody(c, Taken)).ids);
    return c.json({});
  })
  .post('/intake/pull', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    let added = 0;
    // A few pages a run, so a long outage is caught up without holding the timer.
    for (let page = 0; page < 20; page += 1) {
      const items = z.array(IntakeItem).parse((await askProd(deps, 'intake')).items);
      if (items.length === 0) break;
      added += storeFromProd(deps, items);
      await askProd(deps, 'intake/taken', { ids: items.map(({ id }) => id) });
      if (items.length < PAGE) break;
    }
    return c.json({ added });
  })
  .post('/notices', async (c) => {
    requireStudio(c);
    return c.json({ done: await takeNotices(c.get('deps'), (await parseBody(c, HandedOver)).notices) });
  })
  .get('/reports', (c) => {
    requireStudio(c);
    const { reports } = schema;
    // An archived one is a QA account's, or was answered before the database moved here.
    const open = or(isNull(reports.approval), ne(reports.approval, 'archived'));
    const rows = c.get('deps').db.select({ id: reports.id }).from(reports).where(open).orderBy(asc(reports.createdAt));
    return c.json({ ids: rows.all().map(({ id }) => id) });
  })
  .get('/reports/:id', (c) => {
    requireStudio(c);
    return c.json(reportForStudio(findReport(c.get('deps').db, c.req.param('id'))));
  })
  .post('/reports/pull', async (c) => {
    requireOperator(c);
    const deps = c.get('deps');
    const { ids } = (await askProd(deps, 'reports')) as { ids: string[] };
    const { id, requestKey } = schema.reports;
    // The older ones moved to prod with the database, so they are here under their own id.
    const here = new Set(deps.db.select({ id, requestKey }).from(schema.reports).all().flatMap(Object.values));
    let added = 0;
    for (const id of ids.filter((id) => !here.has(id) && !here.has(prodReportKey(id)))) {
      try {
        await recordProdReport(deps, id, await askProd(deps, `reports/${encodeURIComponent(id)}`));
        added += 1;
      } catch (error) {
        // One that cannot be stored, such as a report about a game deleted here, must not hold back the others.
        deps.log({ event: 'prod_report_not_copied', reportId: id, reason: (error as Error).message });
      }
    }
    return c.json({ added });
  });
