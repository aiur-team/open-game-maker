import { Hono } from 'hono';
import { z } from 'zod';

import {
  SCENE_MODEL_PACK_ADAPTER,
  SceneDocSchema,
  SceneIdSchema,
  type AssetsLock,
  type SceneDoc,
} from '@ogm/contracts';
import { emptyScene, InvalidSceneError, SceneBaseUnavailableError } from '@ogm/design-log';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { readGameLock, readSceneFiles, sceneFilesExist } from '../scenery/source.js';
import {
  creatorAuthor,
  readScene,
  SceneAlreadyExistsError,
  seedRefusal,
  seedScene,
  writeScene,
  type SceneStore,
} from './store.js';

export const prefix = '/api/v1';

/** The game's main checkout, where scenes committed to the repository are read from on first open. */
function checkoutOf(c: { get(key: 'deps'): ApiBindings['Variables']['deps'] }, game: GameRow) {
  if (!game.slug || game.githubPath == null) return undefined;
  const daemon = daemonRowForGame(c.get('deps').db, game.id);
  return daemon ? { checkout: daemon.checkoutPath, path: game.githubPath } : undefined;
}

/** The shared store for a scene, started from the repository's copy the first time anyone opens it. */
export async function sharedScene(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
): Promise<SceneStore | undefined> {
  const db = c.get('deps').db;
  const stored = readScene(db, game.id, scene);
  if (stored) return stored;
  const target = checkoutOf(c, game);
  const files = target ? await readSceneFiles(target.checkout, target.path, scene).catch(() => undefined) : undefined;
  /* A scene file copied from another game must not become this game's shared scene. */
  if (!files || !game.slug || seedRefusal(files, { game: game.slug, scene })) return undefined;
  return seedScene(db, game.id, files, new Date());
}

/**
 * Facing images of the game's locked iso sprites, served by the scenery asset route; the map maker draws with them. A
 * piece the scene uses that was drawn once (a game-made image with no facings) is drawn from its own file.
 */
export function spriteUrls(
  gameId: string,
  lock: AssetsLock,
  used: ReadonlySet<string> = new Set(),
): Record<string, { facings: Record<string, string> }> {
  const sprites: Record<string, { facings: Record<string, string> }> = {};
  const url = (index: number, sha256: string, path: string) =>
    `${prefix}/games/${encodeURIComponent(gameId)}/scenery/assets/${index}/${sha256}/${path.split('/').map(encodeURIComponent).join('/')}`;
  lock.assets.forEach((entry, index) => {
    const sprite = entry.meta?.sprite;
    const facings: Record<string, string> = {};
    if (sprite?.drawn_view === 'iso' && sprite.facings) {
      for (const [facing, path] of Object.entries(sprite.facings)) {
        if (typeof path === 'string') facings[facing] = url(index, entry.sha256, path);
      }
    } else if (used.has(entry.id) && entry.path.toLowerCase().endsWith('.png')) {
      facings.E = url(index, entry.sha256, entry.path);
    }
    if (Object.keys(facings).length > 0) sprites[entry.id] = { facings };
  });
  return sprites;
}

/** Every asset a scene draws. */
function usedAssets(doc: SceneDoc): Set<string> {
  return new Set([
    ...Object.values(doc.layers).flatMap((layer) => Object.values(layer.tiles ?? {}).map((tile) => tile.asset)),
    ...Object.values(doc.objects).map((object) => object.asset),
  ]);
}

const SaveSchema = z.strictObject({
  baseRev: z.number().int().nonnegative(),
  doc: SceneDocSchema,
  label: z.string().max(200).optional(),
});
const RevisionRequestSchema = z.union([
  SaveSchema,
  z.strictObject({ baseRev: z.literal(0), createOnly: z.literal(true) }),
]);

async function createBlankModelScene(
  c: { get(key: 'deps'): ApiBindings['Variables']['deps'] },
  game: GameRow,
  scene: string,
  author: string,
) {
  if (!game.slug) throw new HttpError(400, 'invalid_request');
  const db = c.get('deps').db;
  if (readScene(db, game.id, scene)) throw new HttpError(409, 'scene_conflict');
  const target = checkoutOf(c, game);
  if (!target) throw new HttpError(503, 'scene_source_unavailable');
  const reserved = await sceneFilesExist(target.checkout, target.path, scene).catch(() => {
    throw new HttpError(503, 'scene_source_unavailable');
  });
  if (reserved) throw new HttpError(409, 'scene_conflict');
  const doc: SceneDoc = {
    ...emptyScene(game.slug, scene, SCENE_MODEL_PACK_ADAPTER),
    bounds: { width: 16, height: 16 },
    layers: { objects: { kind: 'objects', order: 0 } },
  };
  let result;
  try {
    result = writeScene(db, game.id, {
      doc,
      baseRev: 0,
      author,
      source: 'editor',
      label: 'New scene',
      now: new Date(),
      createOnly: true,
    });
  } catch (error) {
    if (error instanceof SceneAlreadyExistsError) throw new HttpError(409, 'scene_conflict');
    throw error;
  }
  if (!result.ok || !result.revision) throw new HttpError(409, 'scene_conflict');
  return { ...result.head, author };
}

export default new Hono<ApiBindings>()
  .get('/games/:gameId/editor/scenes/:scene', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    if (!scene.success) throw new HttpError(400, 'invalid_request');
    const store = await sharedScene(c, game, scene.data);
    if (!store) throw new HttpError(404, 'scene_not_found');
    const target = checkoutOf(c, game);
    let sprites: ReturnType<typeof spriteUrls> = {};
    if (target) {
      try {
        sprites = spriteUrls(
          c.req.param('gameId'),
          (await readGameLock(target.checkout, target.path)).lock,
          usedAssets(store.head.doc),
        );
      } catch {
        /* A game with no readable lock opens with no pictures; its tiles still show as outlines. */
      }
    }
    const last = store.log.at(-1);
    c.header('Cache-Control', 'private, no-store');
    return c.json({ rev: store.head.rev, doc: store.head.doc, author: last?.author ?? null, sprites });
  })
  .post('/games/:gameId/editor/scenes/:scene/revisions', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    const body = RevisionRequestSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!scene.success || !body.success) throw new HttpError(400, 'invalid_request');
    const author = creatorAuthor(principal.displayName);
    if ('createOnly' in body.data) {
      const created = await createBlankModelScene(c, game, scene.data, author);
      c.header('Cache-Control', 'private, no-store');
      return c.json(created, 201);
    }
    const { doc, baseRev, label } = body.data;
    const existing = await sharedScene(c, game, scene.data);
    if (!existing) throw new HttpError(404, 'scene_not_found');
    if (doc.scene !== scene.data || doc.game !== existing.head.doc.game) throw new HttpError(400, 'invalid_request');
    let result;
    try {
      result = writeScene(c.get('deps').db, game.id, {
        doc,
        baseRev,
        author,
        source: 'editor',
        label: label ?? '',
        now: new Date(),
      });
    } catch (error) {
      if (error instanceof InvalidSceneError || error instanceof SceneBaseUnavailableError) {
        throw new HttpError(409, 'scene_conflict');
      }
      throw error;
    }
    /* A creator's write is never refused (#1207: Kevin's edit wins); a failed result here is a store bug. */
    if (!result.ok) throw new HttpError(409, 'scene_conflict');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ rev: result.head.rev, doc: result.head.doc, saved: result.revision !== null });
  });
