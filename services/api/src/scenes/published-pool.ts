import { lstat, open, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { ScenePoolSchema, type SceneEntry, type ScenePool, type SceneRef } from '@ogm/contracts';
import { sha256Canonical } from '@ogm/design-log';
import { buildDir, isComplete, resolveFile } from '@ogm/games-host/layout';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { recentlySupersededBuild } from '../artifacts/published.js';
import { canPlayBuild, inspectGrant } from '../artifacts/grants.js';
import type { GameRow } from '../games/games.js';
import { sceneGameSlugs } from './identity.js';
import { MAX_POOL_BYTES, SCENE_POOL_FILE } from './packaged-pool.js';
import { EARLIER_POOLS, releaseOfSnapshot, releasePool, releasesOfBuild } from './release-pool.js';

const MAX_CACHED_POOLS = 16;
export type Pool = { refs: SceneEntry[]; jsonHeads: string[] };
type CachedPool = { path: string; size: number; modified: number; changed: number; pool: Pool };
const keptPools = new WeakMap<AppDeps, Map<string, Pool>>();
const caches = new WeakMap<AppDeps, Map<string, CachedPool>>();
const pendingLoads = new WeakMap<AppDeps, Map<string, Promise<Pool>>>();

/** A build parses a head strictly, so the creator's values go with the list and never with the head. */
export function readablePool(scenes: ScenePool['scenes']): Pool {
  return {
    refs: scenes.map(({ rev, doc, fields }) => ({
      ...{ scene: doc.scene, rev, hash: sha256Canonical(doc) },
      ...(fields ? { fields } : {}),
    })),
    jsonHeads: scenes.map(({ rev, doc }) => JSON.stringify({ rev, doc })),
  };
}

/** A pool that is kept as text and never changes under its `id`; undefined when `read` finds none. */
export function keptPool(deps: AppDeps, id: string, read: () => string | undefined): Pool | undefined {
  const cache = keptPools.get(deps) ?? new Map<string, Pool>();
  keptPools.set(deps, cache);
  let pool = cache.get(id);
  if (!pool) {
    const text = read();
    if (text === undefined) return undefined;
    pool = readablePool(ScenePoolSchema.parse(JSON.parse(text)).scenes);
  }
  cache.delete(id);
  cache.set(id, pool);
  if (cache.size > MAX_CACHED_POOLS) cache.delete(cache.keys().next().value!);
  return pool;
}

/**
 * The pool a game gets a scene from: the first of these that has exactly the revision it asks for. Two versions can
 * share a build, and a match that began on the older one still asks for its scenes (#3947). `pools` starts with the one
 * players have now, which also says why a scene is refused.
 */
export async function poolHolding(asked: SceneRef, pools: (() => Pool | Promise<Pool>)[]): Promise<Pool> {
  const now = await pools[0]!();
  const holds = ({ refs }: Pool) =>
    refs.some(({ scene, rev, hash }) => scene === asked.scene && rev === asked.rev && hash === asked.hash);
  if (holds(now)) return now;
  for (const read of pools.slice(1)) {
    const pool = await read();
    if (holds(pool)) return pool;
  }
  return now;
}

/** The player's rule for a build's scenes: one they may play, or one that a grant of theirs still holds. */
export async function requirePoolReader(
  deps: AppDeps,
  game: GameRow,
  build: string | undefined,
  principal: Parameters<typeof canPlayBuild>[2],
  token?: string,
): Promise<{ build: string; snapshotId?: string }> {
  if (!build) throw new HttpError(404, 'build_not_found');
  const grant = token ? await inspectGrant(deps, token, game.id, build) : undefined;
  const held = grant?.allowed && grant.kind === 'player' && grant.userId === principal.userId;
  /* A saved game keeps its own scenes, also while its build is the one players have. */
  if (held && grant.snapshotId) return { build, snapshotId: grant.snapshotId };
  if (!canPlayBuild(deps, game, principal, build) && !(held && recentlySupersededBuild(deps, game.id, build)))
    throw new HttpError(404, 'build_not_found');
  return { build };
}

/**
 * A build's pools, the one this player has first: of the live release, or of the one their saved game was made on. A
 * release without a pool of its own plays the one in the build's file, and so does a build that was never released.
 */
export async function publishedScenePools(
  deps: AppDeps,
  game: GameRow,
  asked: string | undefined,
  principal: Parameters<typeof canPlayBuild>[2],
  token?: string,
): Promise<(() => Pool | Promise<Pool>)[]> {
  const { build, snapshotId } = await requirePoolReader(deps, game, asked, principal, token);
  const packaged = () => builtScenePool(deps, game, build);
  const released = releasesOfBuild(deps, game.id, build);
  const own = snapshotId === undefined ? released[0] : releaseOfSnapshot(deps, snapshotId, released);
  const order = own === undefined ? released : [own, ...released.filter((id) => id !== own)];
  const pools = order
    .slice(0, EARLIER_POOLS)
    .map((id) => () => keptPool(deps, `release:${id}`, () => releasePool(deps.db, id, build)) ?? packaged());
  return own === undefined ? [packaged, ...pools] : [...pools, packaged];
}

/** The pool a build brings: an immutable file in its artifact, which opts its scenes in. */
async function builtScenePool(deps: AppDeps, game: GameRow, build: string): Promise<Pool> {
  let directory: string;
  try {
    directory = buildDir(deps.config.gamesRoot, game.id, build);
  } catch {
    throw new HttpError(404, 'build_not_found');
  }
  if (!(await isComplete(directory))) throw new HttpError(503, 'scene_source_unavailable');
  try {
    await lstat(join(directory, SCENE_POOL_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { refs: [], jsonHeads: [] };
    throw new HttpError(503, 'scene_source_unavailable');
  }
  const path = await resolveFile(directory, SCENE_POOL_FILE);
  if (!path) throw new HttpError(503, 'scene_source_unavailable');
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_POOL_BYTES) throw new Error('invalid scene pool file');
    const owners = sceneGameSlugs(deps.db, game);
    let cache = caches.get(deps);
    if (!cache) caches.set(deps, (cache = new Map()));
    const key = `${game.id}\n${game.slug}\n${build}\n${[...owners].join(',')}`;
    const cached = cache.get(key);
    if (
      cached &&
      cached.path === path &&
      cached.size === info.size &&
      cached.modified === info.mtimeMs &&
      cached.changed === info.ctimeMs
    ) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.pool;
    }
    let pending = pendingLoads.get(deps);
    if (!pending) pendingLoads.set(deps, (pending = new Map()));
    const loadKey = JSON.stringify([key, path, info.size, info.mtimeMs, info.ctimeMs]);
    const previous = pending.get(loadKey);
    if (previous) return await previous;
    const load = (async () => {
      const handle = await open(path, 'r');
      const bytes = Buffer.alloc(info.size + 1);
      let length = 0;
      try {
        while (length < bytes.length) {
          const read = await handle.read(bytes, length, bytes.length - length, length);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
      } finally {
        await handle.close();
      }
      if (length !== info.size) throw new Error('scene pool changed while reading');
      const pool = ScenePoolSchema.parse(JSON.parse(bytes.subarray(0, length).toString('utf8')));
      const seen = new Set<string>();
      for (const { rev, doc } of pool.scenes) {
        if (rev < 1 || !game.slug || !owners.has(doc.game) || seen.has(doc.scene))
          throw new Error('invalid scene pool');
        seen.add(doc.scene);
      }
      const result = readablePool(pool.scenes);
      cache.set(key, { path, size: info.size, modified: info.mtimeMs, changed: info.ctimeMs, pool: result });
      if (cache.size > MAX_CACHED_POOLS) cache.delete(cache.keys().next().value!);
      return result;
    })();
    pending.set(loadKey, load);
    try {
      return await load;
    } finally {
      pending.delete(loadKey);
    }
  } catch {
    throw new HttpError(503, 'scene_source_unavailable');
  }
}
