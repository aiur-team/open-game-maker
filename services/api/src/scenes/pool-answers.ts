import { SceneIdSchema, type SceneEntry, type SceneRef } from '@ogm/contracts';
import type { Context } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { canPlayBuild, issueGrant } from '../artifacts/grants.js';
import type { GameRow } from '../games/games.js';
import type { Pool } from './published-pool.js';

// What a player gets of a published pool, the same from the studio and from prod.

type Player = Parameters<typeof canPlayBuild>[2];

/** Web tabs from before scene settings hand a pool list to the game as it is, and the game drops one with new keys. */
export function forRequest(entries: readonly SceneEntry[], withFields: boolean): SceneEntry[] {
  return withFields ? [...entries] : entries.map(({ scene, rev, hash }) => ({ scene, rev, hash }));
}

/** The exact revision a game asks for. */
export function askedScene(c: Context<ApiBindings>): SceneRef {
  const scene = SceneIdSchema.safeParse(c.req.param('scene'));
  const rawRev = c.req.query('rev');
  const hash = c.req.query('hash');
  if (!scene.success || rawRev === undefined || !/^[1-9][0-9]*$/.test(rawRev) || !hash || !/^[0-9a-f]{64}$/.test(hash))
    throw new HttpError(400, 'invalid_request');
  const rev = Number(rawRev);
  if (!Number.isSafeInteger(rev)) throw new HttpError(400, 'invalid_request');
  return { scene: scene.data, rev, hash };
}

/** A grant for the build, so that a game that is running keeps its scenes after a newer version came. */
async function grantFor(c: Context<ApiBindings>, game: GameRow, principal: Player): Promise<string | null> {
  const deps = c.get('deps');
  const build = c.req.query('build');
  if (!build || !canPlayBuild(deps, game, principal, build)) return null;
  return issueGrant(deps, game.id, build, principal.userId, c.req.raw.headers, 'player').catch(() => null);
}

export async function poolList(c: Context<ApiBindings>, game: GameRow, principal: Player, pool: Pool) {
  c.header('Cache-Control', 'private, no-store');
  const grant = await grantFor(c, game, principal);
  return c.json({ scenes: forRequest(pool.refs, c.req.query('fields') === '1'), ...(grant ? { grant } : {}) });
}

export async function poolScene(
  c: Context<ApiBindings>,
  game: GameRow,
  principal: Player,
  pool: Pool,
  asked: SceneRef,
) {
  const index = pool.refs.findIndex((ref) => ref.scene === asked.scene);
  const ref = pool.refs[index];
  if (!ref) throw new HttpError(404, 'scene_not_found');
  if (ref.rev !== asked.rev || ref.hash !== asked.hash) throw new HttpError(409, 'scene_revision_changed');
  c.header('Cache-Control', 'private, no-store');
  const grant = await grantFor(c, game, principal);
  const suffix = grant ? `,"grant":${JSON.stringify(grant)}` : '';
  return c.body(`{"head":${pool.jsonHeads[index]}${suffix}}`, 200, {
    'Content-Type': 'application/json; charset=UTF-8',
  });
}
