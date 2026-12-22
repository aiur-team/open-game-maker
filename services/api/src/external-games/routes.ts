import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import { remoteUpdate } from './commit-client.js';
import { externalSource } from './source.js';

export const prefix = '/api/v1';

const routes = new Hono<ApiBindings>()
  .get('/games/:gameId/external-source', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    if (!isCurrentGameEditor(c.get('deps'), game, requirePrincipal(c, ['user']))) throw new HttpError(403, 'forbidden');
    c.header('Cache-Control', 'private, no-store');
    const source = await externalSource(c.get('deps').db, game);
    if (!source) return c.json({ imported: false });
    return c.json({
      imported: true,
      title: source.title,
      fork: source.fork,
      upstream: source.upstream,
      importedRevision: source.importedRevision,
      verified: source.verified,
      updateStatus: source.updateStatus,
    });
  })
  .get('/games/:gameId/upstream-update', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    if (!isCurrentGameEditor(c.get('deps'), game, principal)) throw new HttpError(403, 'forbidden');
    c.header('Cache-Control', 'private, no-store');
    const source = await externalSource(c.get('deps').db, game);
    if (!source) throw new HttpError(404, 'import_not_found');
    if (!source.sourceId || !source.targetId) return c.json({ status: 'unknown' });
    try {
      return c.json(
        await remoteUpdate(c.get('deps'), game.id, {
          upstream: source.upstream,
          sourceId: source.sourceId,
          targetId: source.targetId,
          importedRevision: source.importedRevision,
        }),
      );
    } catch {
      throw new HttpError(503, 'upstream_check_unavailable');
    }
  });

export default routes;
