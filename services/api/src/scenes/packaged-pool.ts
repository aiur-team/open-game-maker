import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { editorSubcategories, ScenePoolSchema, type GameManifest, type ScenePool } from '@ogm/contracts';
import { canonical } from '@ogm/design-log';

import type { AppDeps } from '../app/types.js';
import { PublishFailure } from '../builds/publish-failure.js';
import { findGame } from '../games/games.js';
import { sceneGameSlugs } from './identity.js';
import { allSceneSettings, inOwnPool, mayPublish, sentFields } from './settings.js';
import { readSceneHead, sceneIds } from './store.js';

export const SCENE_POOL_FILE = 'scene-pool.v1.json';
export const MAX_POOL_BYTES = 2 * 1024 * 1024;
const MAX_POOL_SCENES = 1000;

type Manifest = Pick<GameManifest, 'editorCategories'>;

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
 * The scenes in a build's files, and those that packaging them now would leave there; none for a game that declares no
 * pool. The creator decides scene by scene. One the game accepted at exactly its current revision goes in. One that is
 * out of the pool, deleted or refused stays out. One that still waits for the game's check changes nothing, and neither
 * does a scene that only the build's own pool holds.
 */
async function poolScenes(deps: AppDeps, gameId: string, files: string, { editorCategories = [] }: Manifest) {
  if (!editorCategories.flatMap(editorSubcategories).some(({ kind }) => kind === 'scenes'))
    return { built: [], now: [] };
  const slugs = sceneGameSlugs(deps.db, findGame(deps.db, gameId));
  const built = await builtPool(join(files, SCENE_POOL_FILE), slugs);
  const pool = new Map(built.map((entry) => [entry.doc.scene, entry]));
  const settingsOf = allSceneSettings(deps.db, gameId);
  for (const scene of sceneIds(deps.db, gameId)) {
    const settings = settingsOf(scene);
    const head = readSceneHead(deps.db, gameId, scene);
    if (head && mayPublish(settings, head.rev)) pool.set(scene, { ...head, ...sentFields(settings.fields) });
    else if (!inOwnPool(settings)) pool.delete(scene);
  }
  return { built, now: [...pool.values()] };
}

/** Whether another build would hold a scene that this one doesn't hold as it is now. */
export async function lacksScene(deps: AppDeps, gameId: string, files: string, manifest: Manifest): Promise<boolean> {
  const { built, now } = await poolScenes(deps, gameId, files, manifest);
  const held = new Set(built.map((entry) => canonical(entry)));
  return now.some((entry) => !held.has(canonical(entry)));
}

/**
 * Puts the creator's scenes into a build of a game that declares a pool, before the build is hashed, uploaded and
 * sealed (#3020).
 */
export async function packageScenePool(
  deps: AppDeps,
  gameId: string,
  files: string,
  manifest: Manifest,
): Promise<void> {
  const { built, now: scenes } = await poolScenes(deps, gameId, files, manifest);
  if (scenes.length === 0 && built.length === 0) return;
  const content = JSON.stringify({ version: 1, scenes } satisfies ScenePool);
  const bytes = Buffer.byteLength(content);
  if (scenes.length > MAX_POOL_SCENES || bytes > MAX_POOL_BYTES) {
    const size = `${scenes.length} scenes in ${(bytes / 1024 / 1024).toFixed(1)} MiB`;
    throw new PublishFailure(`scene_pool_too_large: ${size}, and a build holds ${MAX_POOL_SCENES} in 2 MiB`);
  }
  await writeFile(join(files, SCENE_POOL_FILE), content);
}
