import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { gameCheckout } from '../game-source/game-checkout.js';
import type { GameRow } from '../games/games.js';
import { readSceneFiles, sceneFilesExist } from '../scenery/source.js';
import { sceneGameSlugs } from './identity.js';
import { sceneSettings } from './settings.js';
import { readScene, readSceneHead, sceneIds, seedRefusal, seedScene, type SceneStore } from './store.js';

/** The game's main checkout, where scenes committed to the repository are read from on first open. */
export function checkoutOf(c: { get(key: 'deps'): ApiBindings['Variables']['deps'] }, game: GameRow) {
  return gameCheckout(c.get('deps'), game);
}

/** The shared store for a scene, started from the repository's copy the first time anyone opens it. */
export async function sharedScene(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<SceneStore | undefined> {
  const db = c.get('deps').db;
  const stored = readScene(db, game.id, scene);
  if (stored && stored.head.rev > 0) return stored;
  const target = await checkoutOf(c, game);
  const files = target ? await readSceneFiles(target.checkout, target.path, scene).catch(() => undefined) : undefined;
  /* A scene file copied from another game must not become this game's shared scene. */
  if (
    files &&
    sceneGameSlugs(db, game).has(files.head.doc.game) &&
    !seedRefusal(files, { game: files.head.doc.game, scene })
  )
    return seedScene(db, game.id, files, new Date(), { replaceUnsaved: true });
  if (!stored) return undefined;

  // A blank workspace may continue once the repository is known to have no saved history for this ID.
  const reserved = await repositorySceneExists(c, game, scene);
  const current = readScene(db, game.id, scene) ?? stored;
  if (reserved && current.head.rev === 0) throw new HttpError(503, 'scene_source_unavailable');
  return current;
}

/** The shared store for a scene the creator hasn't deleted. */
export async function openableScene(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<SceneStore | undefined> {
  return sceneSettings(c.get('deps').db, game.id, scene).deleted ? undefined : sharedScene(c, game, scene);
}

/** Runtime reads never seed or change the editor's shared store. */
export async function runtimeScene(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
) {
  if (sceneSettings(c.get('deps').db, game.id, scene).deleted) return undefined;
  const stored = readSceneHead(c.get('deps').db, game.id, scene);
  if (stored && stored.rev > 0) return stored;
  const target = await checkoutOf(c, game);
  if (!target) throw new HttpError(503, 'scene_source_unavailable');
  let files: Awaited<ReturnType<typeof readSceneFiles>>;
  try {
    files = await readSceneFiles(target.checkout, target.path, scene, {
      gameSlugs: sceneGameSlugs(c.get('deps').db, game),
      strict: true,
    });
  } catch {
    throw new HttpError(503, 'scene_source_unavailable');
  }
  return files?.head;
}

export async function repositorySceneExists(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<boolean> {
  const target = await checkoutOf(c, game);
  if (!target) throw new HttpError(503, 'scene_source_unavailable');
  try {
    return await sceneFilesExist(target.checkout, target.path, scene);
  } catch {
    throw new HttpError(503, 'scene_source_unavailable');
  }
}

/** A missing or unreadable repository must never be mistaken for a free scene id. */
export async function assertSceneAbsent(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<void> {
  if (readSceneHead(c.get('deps').db, game.id, scene) || (await repositorySceneExists(c, game, scene))) {
    throw new HttpError(409, 'scene_conflict');
  }
}

/** An id for a new scene. A deleted scene keeps its own, and a missing repository is never mistaken for a free id. */
export async function freeSceneId(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
): Promise<string> {
  const taken = sceneIds(c.get('deps').db, game.id);
  let n = taken.size + 1;
  while (taken.has(`scene-${n}`) || (await repositorySceneExists(c, game, `scene-${n}`))) n += 1;
  return `scene-${n}`;
}

/** An agent may seed or create only when the repository is known not to contain this scene. */
export async function sharedSceneForAgent(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<SceneStore | undefined> {
  const store = await sharedScene(c, game, scene);
  if (store) return store;
  try {
    await assertSceneAbsent(c, game, scene);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      const concurrent = readScene(c.get('deps').db, game.id, scene);
      if (concurrent) return concurrent;
      throw new HttpError(503, 'scene_source_unavailable');
    }
    throw error;
  }
  return undefined;
}
