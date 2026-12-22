import { lstat, open, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { ScenePoolSchema, type SceneEntry, type SceneHead, type ScenePool } from '@ogm/contracts';
import { sha256Canonical } from '@ogm/design-log';
import { buildDir, isComplete, resolveFile } from '@ogm/games-host/layout';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { recentlySupersededBuild } from '../artifacts/published.js';
import { canPlayBuild, inspectGrant } from '../artifacts/grants.js';
import type { GameRow } from '../games/games.js';
import { sceneGameSlugs } from './identity.js';
import { MAX_POOL_BYTES, SCENE_POOL_FILE } from './packaged-pool.js';

const MAX_CACHED_POOLS = 16;
type Pool = { heads: SceneHead[]; refs: SceneEntry[]; jsonHeads: string[] };
type CachedPool = { path: string; size: number; modified: number; changed: number; pool: Pool };
const caches = new WeakMap<AppDeps, Map<string, CachedPool>>();
const pendingLoads = new WeakMap<AppDeps, Map<string, Promise<Pool>>>();

/** A build parses a head strictly, so the creator's values go with the list and never with the head. */
function readablePool(scenes: ScenePool['scenes']): Pool {
  const heads = scenes.map(({ rev, doc }) => ({ rev, doc }));
  return {
    heads,
    refs: scenes.map(({ rev, doc, fields }) => ({
      ...{ scene: doc.scene, rev, hash: sha256Canonical(doc) },
      ...(fields ? { fields } : {}),
    })),
    jsonHeads: heads.map((head) => JSON.stringify(head)),
  };
}

/** Published builds opt scenes in by including an immutable snapshot in their artifact. */
export async function publishedScenePool(
  deps: AppDeps,
  game: GameRow,
  build: string | undefined,
  principal: Parameters<typeof canPlayBuild>[2],
  token?: string,
): Promise<Pool> {
  if (!build) throw new HttpError(404, 'build_not_found');
  if (!canPlayBuild(deps, game, principal, build)) {
    const grant = token ? await inspectGrant(deps, token, game.id, build) : undefined;
    if (
      !grant?.allowed ||
      grant.kind !== 'player' ||
      grant.userId !== principal.userId ||
      (!grant.snapshotBound && !recentlySupersededBuild(deps, game.id, build))
    )
      throw new HttpError(404, 'build_not_found');
  }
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
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { heads: [], refs: [], jsonHeads: [] };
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
