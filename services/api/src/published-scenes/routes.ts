import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { passToStudio } from '../app/studio-pass.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { canPlayBuild, issueGrant } from '../artifacts/grants.js';
import { authorizedGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { promotedScenes, promotionsOfBuild } from '../promotions/store.js';
import { askedScene, poolList, poolScene } from '../scenes/pool-answers.js';
import { keptPool, poolHolding, readablePool, requirePoolReader, type Pool } from '../scenes/published-pool.js';
import { EARLIER_POOLS } from '../scenes/release-pool.js';

export const prefix = '/api/v1/games';

/**
 * The pools that came with the build, newest first. A promotion never changes, so its id is the key. Whose scenes they
 * are was checked when the studio packaged them: prod may not know an old address of the game, or the game it was copied
 * from.
 */
function promotedPools(deps: AppDeps, game: GameRow, build: string): (() => Pool)[] {
  const ids = promotionsOfBuild(deps.db, game.id, build, EARLIER_POOLS);
  if (!ids.length) return [() => readablePool([])];
  return ids.map((id) => () => {
    try {
      return keptPool(deps, id, () => promotedScenes(deps.db, id)) ?? readablePool([]);
    } catch {
      deps.log({ event: 'published_scenes_unreadable', gameId: game.id, buildId: build });
      throw new HttpError(503, 'scene_source_unavailable');
    }
  });
}

/**
 * Prod only (#3681): the scenes that a creator put in the version somebody plays. Prod has no build folders, so they come
 * with the promotion. Makers still get the studio's answer first, which has their drafts.
 */
export default new Hono<ApiBindings>()
  .get('/:gameId/scene-access', passToStudio, async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const build = c.req.query('build');
    const deps = c.get('deps');
    // A moment opens here only on the live version, so it needs no grant of its own.
    if (!build || !canPlayBuild(deps, game, principal, build)) throw new HttpError(404, 'build_not_found');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ grant: await issueGrant(deps, game.id, build, principal.userId, c.req.raw.headers, 'player') });
  })
  .get('/:gameId/scenes', passToStudio, async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const token = c.req.header('x-ogm-scene-grant');
    const { build } = await requirePoolReader(deps, game, c.req.query('build'), principal, token);
    return poolList(c, game, principal, promotedPools(deps, game, build)[0]!());
  })
  .get('/:gameId/scenes/:scene', passToStudio, async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const asked = askedScene(c);
    const deps = c.get('deps');
    const token = c.req.header('x-ogm-scene-grant');
    const { build } = await requirePoolReader(deps, game, c.req.query('build'), principal, token);
    return poolScene(c, game, principal, await poolHolding(asked, promotedPools(deps, game, build)), asked);
  });
