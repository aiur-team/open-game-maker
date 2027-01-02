import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { ownerMayReadPrivate, remoteUpdate } from './commit-client.js';
import { isDeferred, recordAnswer } from './notices.js';
import { externalSource, recordedSource } from './source.js';

export const prefix = '/api/v1';

const Answer = z
  .object({ upstreamRevision: z.string().regex(/^[a-f0-9]{40}$/u), answer: z.enum(['later', 'integrate']) })
  .strict();

/** The signed-in account, if it may edit this game now. */
function editor(c: Context<ApiBindings>) {
  const game = authorizedGame(c, 'game.edit');
  const principal = requirePrincipal(c, ['user']);
  if (!isCurrentGameEditor(c.get('deps'), game, principal)) throw new HttpError(403, 'forbidden');
  c.header('Cache-Control', 'private, no-store');
  return { deps: c.get('deps'), game, userId: principal.userId };
}

/** An original may be private, so until it is known to be public only those who may read it are given its name. */
const mayNameOriginal = (deps: AppDeps, game: GameRow, userId: string, upstream: string) =>
  userId === deps.config.instanceOwnerId || (userId === game.ownerId && ownerMayReadPrivate(deps, game, upstream));

const routes = new Hono<ApiBindings>()
  .get('/games/:gameId/external-source', async (c) => {
    const { deps, game, userId } = editor(c);
    const source = await externalSource(deps.db, game);
    if (!source) return c.json({ imported: false });
    return c.json({
      imported: true,
      title: source.title,
      fork: source.fork,
      ...(mayNameOriginal(deps, game, userId, source.upstream) ? { upstream: source.upstream } : {}),
      importedRevision: source.importedRevision,
      verified: source.verified,
      updateStatus: source.updateStatus,
    });
  })
  .get('/games/:gameId/upstream-update', async (c) => {
    const { deps, game, userId } = editor(c);
    const source = await externalSource(deps.db, game);
    if (!source) throw new HttpError(404, 'import_not_found');
    const { sourceId, targetId, upstream, importedRevision } = source;
    if (!sourceId || !targetId) return c.json({ status: 'unknown' });
    try {
      const update = await remoteUpdate(deps, game, { upstream, sourceId, targetId, importedRevision });
      const name = 'isPublic' in update && update.isPublic ? { upstream } : {};
      if (update.status === 'unreadable') {
        const refused = !ownerMayReadPrivate(deps, game, upstream);
        return c.json({ status: 'unreadable', ...(refused ? { ownerMustConnect: true } : {}) });
      }
      if (update.status === 'rewritten') return c.json({ status: 'unknown', ...name });
      if (update.status !== 'available') return c.json({ status: update.status, ...name });
      const { currentRevision, upstreamRevision } = update;
      const deferred = isDeferred(deps.sqlite, userId, game.id, upstreamRevision) ? { deferred: true } : {};
      return c.json({ status: 'available', currentRevision, upstreamRevision, ...deferred, ...name });
    } catch {
      throw new HttpError(503, 'upstream_check_unavailable');
    }
  })
  .post('/games/:gameId/upstream-update/answer', async (c) => {
    const { deps, game, userId } = editor(c);
    const { upstreamRevision, answer } = await parseBody(c, Answer);
    if (!recordedSource(deps.db, game)) throw new HttpError(404, 'import_not_found');
    recordAnswer(deps.sqlite, userId, game, upstreamRevision, answer);
    return c.body(null, 204);
  });

export default routes;
