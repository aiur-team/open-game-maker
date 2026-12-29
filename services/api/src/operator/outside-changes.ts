import { ChangeWorkFailedSchema } from '@ogm/contracts';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { HttpError } from '../app/errors.js';
import { requireOperator } from '../app/internal-auth.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { ARCHIVE_LIMITS, BadArchive } from '../builds/untar.js';
import { changeRecord, nextWork, refuseWork, saveChange } from '../game-source/change-builds.js';
import { createPreview } from '../previews/store.js';

/** The build that the host was given; one that was replaced since then changes nothing any more. */
function underWay(c: Context<ApiBindings>, kind: 'preview' | 'publish', commit: string | undefined) {
  const change = Number(c.req.param('change'));
  const record = changeRecord(c.get('deps'), c.req.param('gameId')!, change);
  if (!record) throw new HttpError(404, 'change_not_found');
  if (record[kind]?.state !== 'building' || record[kind].commit !== commit) throw new HttpError(409, 'change_replaced');
  return record;
}

/** For the host that builds changes from outside (#4698): what to build, and what came of it. */
export const outsideChangeRoutes = new Hono<ApiBindings>()
  .use('/changes/*', async (c, next) => {
    requireOperator(c);
    await next();
  })
  .post('/changes/next', (c) => {
    const work = nextWork(c.get('deps'));
    return work ? c.json(work) : c.body(null, 204);
  })
  .post('/changes/:gameId/:change/failed', async (c) => {
    const { kind, commit, check, detail } = await parseBody(c, ChangeWorkFailedSchema);
    const record = underWay(c, kind, commit);
    refuseWork(c.get('deps'), record, kind, { check, ...(detail ? { detail } : {}) });
    return c.body(null, 204);
  })
  .post('/changes/:gameId/:change/preview', bodyLimit({ maxSize: ARCHIVE_LIMITS.compressedBytes }), async (c) => {
    const deps = c.get('deps');
    const commit = c.req.header('x-gm-sha');
    const { gameId, change, ticket } = underWay(c, 'preview', commit);
    const archive = Buffer.from(await c.req.arrayBuffer());
    let made;
    try {
      made = await createPreview(deps, gameId, String(ticket), commit!, archive);
    } catch (error) {
      if (!(error instanceof BadArchive)) throw error;
      refuseWork(deps, underWay(c, 'preview', commit), 'preview', { check: 'preview build', detail: error.message });
      throw new HttpError(422, error.message);
    }
    const record = underWay(c, 'preview', commit);
    const checking = { state: 'checking' as const, buildId: made.buildId, tries: 0, at: new Date().toISOString() };
    saveChange(deps, { ...record, preview: { ...record.preview, ...checking } });
    deps.log({ event: 'change_preview_built', gameId, change });
    return c.json({ buildId: made.buildId }, 201);
  });
