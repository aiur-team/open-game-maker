import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { bearerToken, requireOperator, sameSecret } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { applyIdentitySnapshot, parseSnapshot, readIdentitySnapshot, snapshotCursor } from './snapshot.js';

// Prod answers the pull with OGM_PROMOTION_TOKEN; the studio's host timer (ops/bin/ogm-sync-identities) asks its own
// API to pull, so the NUC only ever dials out (#3322).
export const prefix = '/internal/sync';

const CURSOR_KEY = 'identity_sync:cursor';

export default new Hono<ApiBindings>()
  .get('/identities', (c) => {
    const token = c.get('deps').config.promotionToken;
    const given = bearerToken(c);
    if (!token || !given || !sameSecret(given, token)) throw new HttpError(401, 'unauthenticated');
    const snapshot = readIdentitySnapshot(c.get('deps').sqlite);
    const cursor = snapshotCursor(snapshot);
    return c.json({ cursor, rows: c.req.query('since') === cursor ? null : snapshot });
  })
  .post('/identities/pull', async (c) => {
    requireOperator(c);
    const { db, sqlite, config } = c.get('deps');
    if (config.identitySource !== 'prod' || !config.prodApiUrl || !config.promotionToken) {
      throw new HttpError(409, 'identity_source_not_prod');
    }
    const since = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, CURSOR_KEY)).get()?.value ?? '';
    const url = new URL('/internal/sync/identities', config.prodApiUrl);
    url.searchParams.set('since', since);
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${config.promotionToken}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new HttpError(502, 'identity_source_failed', `prod answered ${response.status}`);
    const body = (await response.json()) as { cursor?: unknown; rows?: unknown };
    if (typeof body.cursor !== 'string') throw new HttpError(502, 'identity_source_failed', 'no cursor');
    if (body.rows === null) return c.json({ changed: false, cursor: body.cursor });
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
      return applied;
    })();
    return c.json({ changed: true, cursor, counts });
  });
