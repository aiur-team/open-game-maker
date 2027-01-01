import { ScenePoolSchema } from '@ogm/contracts';
import { Hono } from 'hono';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { passToStudio } from '../app/studio-pass.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { canPlayBuild, issueGrant } from '../artifacts/grants.js';
import { authorizedGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { promotedScenes, promotionOfBuild } from '../promotions/store.js';
import { askedScene, poolList, poolScene } from '../scenes/pool-answers.js';
import { readablePool, requirePoolReader, type Pool } from '../scenes/published-pool.js';

export const prefix = '/api/v1/games';

const MAX_CACHED_POOLS = 16;
const caches = new WeakMap<AppDeps, Map<string, Pool>>();

/**
 * The pool that came with the build. A promotion never changes, so its id is the key. Whose scenes they are was checked
 * when the studio packaged them: prod may not know an old address of the game, or the game it was copied from.
 */
function promotedPool(deps: AppDeps, game: GameRow, build: string): Pool {
  const id = promotionOfBuild(deps.db, game.id, build);
  if (!id) return readablePool([]);
  const cache = caches.get(deps) ?? new Map<string, Pool>();
  caches.set(deps, cache);
  let pool = cache.get(id);
  if (!pool) {
    try {
      const text = promotedScenes(deps.db, id);
      pool = readablePool(text === undefined ? [] : ScenePoolSchema.parse(JSON.parse(text)).scenes);
    } catch {
      deps.log({ event: 'published_scenes_unreadable', gameId: game.id, buildId: build });
      throw new HttpError(503, 'scene_source_unavailable');
    }
  }
  cache.delete(id);
  cache.set(id, pool);
  if (cache.size > MAX_CACHED_POOLS) cache.delete(cache.keys().next().value!);
  return pool;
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
    const build = await requirePoolReader(deps, game, c.req.query('build'), principal, token);
    return poolList(c, game, principal, promotedPool(deps, game, build));
  })
  .get('/:gameId/scenes/:scene', passToStudio, async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const asked = askedScene(c);
    const deps = c.get('deps');
    const token = c.req.header('x-ogm-scene-grant');
    const build = await requirePoolReader(deps, game, c.req.query('build'), principal, token);
    return poolScene(c, game, principal, promotedPool(deps, game, build), asked);
  });
