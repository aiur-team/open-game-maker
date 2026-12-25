import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { requirePlayableRelease } from '../design/published-snapshot.js';
import { authorizedGame } from '../games/authorize.js';
import { momentDesign } from '../published-moments/open.js';
import { publishedDesign } from './store.js';

export const prefix = '/api/v1/games';

/**
 * Prod only: the design a game needs to start, at the address the studio's design routes answer (#3723). It has one
 * answer, the live version's stored design, for whoever may play the game, or a moment kept of that version (#3738).
 * A request for a draft or another version is a 404.
 */
const routes = new Hono<ApiBindings>().get('/:gameId/builds/:buildId/design', (c) => {
  c.header('Cache-Control', 'private, no-store');
  const game = authorizedGame(c, 'game.play');
  const deps = c.get('deps');
  const buildId = c.req.param('buildId');
  const releaseId = c.req.query('release');
  const snapshotId = c.req.query('snapshot');
  if (snapshotId !== undefined) {
    const moment = releaseId === undefined ? momentDesign(deps, game, snapshotId, buildId) : undefined;
    if (!moment) throw new HttpError(404, 'build_not_found');
    return c.json(moment);
  }
  if (!releaseId) throw new HttpError(404, 'build_not_found');
  requirePlayableRelease(deps, game, buildId, releaseId);
  const design = publishedDesign(deps, game.id, releaseId, buildId);
  if (!design) {
    deps.log({ event: 'published_design_missing', gameId: game.id, releaseId, buildId });
    throw new HttpError(404, 'build_not_found');
  }
  return c.body(design, 200, { 'Content-Type': 'application/json' });
});

export default routes;
