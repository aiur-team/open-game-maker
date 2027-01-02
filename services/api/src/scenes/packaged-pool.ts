import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { editorSubcategories, ScenePoolSchema, type GameManifest, type ScenePool } from '@ogm/contracts';
import { buildDir } from '@ogm/games-host/layout';

import type { AppDeps } from '../app/types.js';
import { PublishFailure } from '../builds/publish-failure.js';
import { findGame } from '../games/games.js';
import { sceneGameSlugs } from './identity.js';
import { releasedScenes } from './release-pool.js';
import { allSceneSettings, inOwnPool, mayPublish, sentFields } from './settings.js';
import { readSceneHead, sceneIds } from './store.js';

export const SCENE_POOL_FILE = 'scene-pool.v1.json';
export const MAX_POOL_BYTES = 2 * 1024 * 1024;
const MAX_POOL_SCENES = 1000;

/** The pool file of a published build, or undefined when it has none. */
export async function packagedPool(directory: string): Promise<string | undefined> {
  return readFile(join(directory, SCENE_POOL_FILE), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

const hasPool = ({ editorCategories }: Pick<GameManifest, 'editorCategories'>) =>
  (editorCategories ?? []).flatMap(editorSubcategories).some(({ kind }) => kind === 'scenes');

/** The scenes a build brings itself: ones its repository approved, or a fork's from its original. */
async function builtPool(path: string, owners: ReadonlySet<string>): Promise<ScenePool['scenes']> {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!info) return [];
  if (info.size > MAX_POOL_BYTES) throw new PublishFailure('scene_pool_too_large');
  const pool = ScenePoolSchema.safeParse(
    await readFile(path, 'utf8')
      .then(JSON.parse)
      .catch(() => undefined),
  );
  /* Players would get no scenes at all from a pool like this. */
  if (!pool.success || pool.data.scenes.some(({ doc }) => !owners.has(doc.game)))
    throw new PublishFailure('scene_pool_invalid');
  return pool.data.scenes;
}

/**
 * The pool with what the creator decided, scene by scene. One the game accepted at exactly its current revision goes in.
 * One that is out of the pool, deleted or refused stays out. One that still waits for the game's check changes nothing,
 * unless `waiting` says what players had, and neither does a scene that only `built` holds. Undefined when there was no
 * pool and there is none now.
 */
function decidedPool(
  deps: AppDeps,
  gameId: string,
  built: ScenePool['scenes'],
  waiting?: (scene: string, pool: Map<string, ScenePool['scenes'][number]>) => void,
): string | undefined {
  const pool = new Map(built.map((entry) => [entry.doc.scene, entry]));
  const settingsOf = allSceneSettings(deps.db, gameId);
  for (const scene of sceneIds(deps.db, gameId)) {
    const settings = settingsOf(scene);
    const head = readSceneHead(deps.db, gameId, scene);
    if (head && mayPublish(settings, head.rev)) pool.set(scene, { ...head, ...sentFields(settings.fields) });
    else if (!inOwnPool(settings)) pool.delete(scene);
    else waiting?.(scene, pool);
  }
  if (pool.size === 0 && built.length === 0) return undefined;
  const content = JSON.stringify({ version: 1, scenes: [...pool.values()] } satisfies ScenePool);
  const bytes = Buffer.byteLength(content);
  if (pool.size > MAX_POOL_SCENES || bytes > MAX_POOL_BYTES) {
    const size = `${pool.size} scenes in ${(bytes / 1024 / 1024).toFixed(1)} MiB`;
    throw new PublishFailure(`scene_pool_too_large: ${size}, and a build holds ${MAX_POOL_SCENES} in 2 MiB`);
  }
  return content;
}

/** Puts the creator's scenes into a build of a game that declares a pool, before it is hashed and sealed (#3020). */
export async function packageScenePool(
  deps: AppDeps,
  gameId: string,
  files: string,
  manifest: Pick<GameManifest, 'editorCategories'>,
): Promise<void> {
  if (!hasPool(manifest)) return;
  const path = join(files, SCENE_POOL_FILE);
  const built = await builtPool(path, sceneGameSlugs(deps.db, findGame(deps.db, gameId)));
  const content = decidedPool(deps, gameId, built);
  if (content !== undefined) await writeFile(path, content);
}

/**
 * The scenes a release of this build takes along (#3947): the build's own, with what the creator finished or took out
 * since. Of a scene that still waits for the game's check, the newer of what players have
 * and what this build holds stays. Undefined when that is what the
 * build's own file holds. A build whose manifest can't be read is still released, with the scenes players had of it.
 */
export async function poolForRelease(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  manifest: Pick<GameManifest, 'editorCategories'> | undefined,
): Promise<string | undefined> {
  if (manifest && !hasPool(manifest)) return undefined;
  const live = releasedScenes(deps.db, gameId);
  const sameBuild = live?.buildId === buildId;
  if (!manifest) return sameBuild ? live.poolJson : undefined;
  const directory = (id: string) => buildDir(deps.config.gamesRoot, gameId, id);
  const had = live && (live.poolJson ?? (await packagedPool(directory(live.buildId)).catch(() => undefined)));
  const parsed = had === undefined ? undefined : ScenePoolSchema.safeParse(json(had)).data;
  const players = new Map(parsed?.scenes.map((entry) => [entry.doc.scene, entry]));
  const built = await builtPool(
    join(directory(buildId), SCENE_POOL_FILE),
    sceneGameSlugs(deps.db, findGame(deps.db, gameId)),
  );
  const content = decidedPool(deps, gameId, built, (scene, pool) => {
    const entry = players.get(scene);
    const own = pool.get(scene);
    if (entry && (sameBuild || !own || own.rev < entry.rev)) pool.set(scene, entry);
    else if (sameBuild && !entry) pool.delete(scene);
  });
  if (content === (await packagedPool(directory(buildId)))) return undefined;
  /* Nothing is left of the scenes that the build's own file still holds. */
  return content ?? (built.length ? JSON.stringify({ version: 1, scenes: [] } satisfies ScenePool) : undefined);
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
