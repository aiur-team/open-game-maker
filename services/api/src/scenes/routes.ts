import { Hono } from 'hono';
import { z } from 'zod';
import { buildDir, isComplete } from '@ogm/games-host/layout';

import { SceneDocSchema, SceneIdSchema, type AssetsLock, type SceneDoc, type SceneEntry } from '@ogm/contracts';
import { InvalidSceneError, SceneBaseUnavailableError, sha256Canonical } from '@ogm/design-log';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import { authorizedGrantRole } from '../artifacts/authorized-grant.js';
import { canPlayBuild, issueGrant } from '../artifacts/grants.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGame, isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { listSceneDocs, readGameLock } from '../scenery/source.js';
import { editorSceneRoutes } from './editor-routes.js';
import { sceneGameSlugs } from './identity.js';
import { publishedScenePool } from './published-pool.js';
import { allSceneSettings, inOwnPool, sentFields } from './settings.js';
import { assertSceneAbsent, checkoutOf, openableScene, runtimeScene } from './shared.js';
import {
  blankScene,
  creatorAuthor,
  listSceneHeads,
  readSceneHead,
  SceneAlreadyExistsError,
  writeScene,
} from './store.js';

export const prefix = '/api/v1';

function canReadLiveScenes(
  deps: ApiBindings['Variables']['deps'],
  game: GameRow,
  principal: Parameters<typeof isCurrentGameEditor>[2],
): boolean {
  return (
    principal.platformRole !== 'qa' &&
    (principal.platformRole === 'admin' || isCurrentGameEditor(deps, game, principal))
  );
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

/** Only models locked to this game are offered to the map maker. */
export function modelUrls(gameId: string, lock: AssetsLock): Record<string, string> {
  const models: Record<string, string> = {};
  lock.assets.forEach((entry, index) => {
    if (!entry.path.toLowerCase().endsWith('.glb')) return;
    const path = entry.path.split('/').map(encodeURIComponent).join('/');
    models[entry.id] = `${prefix}/games/${encodeURIComponent(gameId)}/scenery/assets/${index}/${entry.sha256}/${path}`;
  });
  return models;
}

/** Every asset a scene draws. */
function usedAssets(doc: SceneDoc): Set<string> {
  return new Set([
    ...Object.values(doc.layers).flatMap((layer) => Object.values(layer.tiles ?? {}).map((tile) => tile.asset)),
    ...Object.values(doc.objects).map((object) => object.asset),
  ]);
}

/** Web tabs from before scene settings hand a pool list to the game as it is, and the game drops one with new keys. */
function forRequest(entries: readonly SceneEntry[], withFields: boolean): SceneEntry[] {
  return withFields ? [...entries] : entries.map(({ scene, rev, hash }) => ({ scene, rev, hash }));
}

const SaveSchema = z.strictObject({
  baseRev: z.number().int().nonnegative(),
  doc: SceneDocSchema,
  label: z.string().max(200).optional(),
  /** The revision that the last refusal named: the creator knows that this save replaces it. */
  replaces: z.number().int().nonnegative().optional(),
});

export default new Hono<ApiBindings>()
  .route('/', editorSceneRoutes)
  .get('/games/:gameId/scene-access', async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const build = c.req.query('build');
    const snapshot = c.req.query('snapshot');
    const deps = c.get('deps');
    if (!build) throw new HttpError(404, 'build_not_found');
    if (snapshot !== undefined) {
      /* A saved snapshot keeps reading the scene pool of the build it captured, without the legacy frame grant. */
      const role = await authorizedGrantRole(deps, principal, game.id, build, c.req.raw.headers, {
        snapshotId: snapshot,
      });
      if (role !== 'player') throw new HttpError(404, 'build_not_found');
      const grant = await issueGrant(deps, game.id, build, principal.userId, c.req.raw.headers, 'player', snapshot);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ grant });
    }
    if (!canPlayBuild(deps, game, principal, build)) throw new HttpError(404, 'build_not_found');
    let complete = false;
    try {
      complete = await isComplete(buildDir(deps.config.gamesRoot, game.id, build));
    } catch {
      // Invalid identifiers are not artifact paths.
    }
    if (!complete) throw new HttpError(404, 'build_not_found');
    const grant = await issueGrant(deps, game.id, build, principal.userId, c.req.raw.headers, 'player');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ grant });
  })
  .get('/games/:gameId/scenes', async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const withFields = c.req.query('fields') === '1';
    c.header('Cache-Control', 'private, no-store');
    if (!canReadLiveScenes(c.get('deps'), game, principal)) {
      const build = c.req.query('build');
      const pool = await publishedScenePool(c.get('deps'), game, build, principal, c.req.header('x-ogm-scene-grant'));
      const grant =
        build && canPlayBuild(c.get('deps'), game, principal, build)
          ? await issueGrant(c.get('deps'), game.id, build, principal.userId, c.req.raw.headers, 'player').catch(
              () => null,
            )
          : null;
      return c.json({
        scenes: forRequest(pool.refs, withFields),
        ...(grant ? { grant } : {}),
      });
    }
    const stored = listSceneHeads(c.get('deps').db, game.id);
    const known = new Set(stored.map(({ scene }) => scene));
    const target = await checkoutOf(c, game);
    if (!target) throw new HttpError(503, 'scene_source_unavailable');
    let files: Awaited<ReturnType<typeof listSceneDocs>>;
    try {
      files = await listSceneDocs(
        target.checkout,
        target.path,
        sceneGameSlugs(c.get('deps').db, game),
        known,
        true,
        true,
      );
    } catch {
      throw new HttpError(503, 'scene_source_unavailable');
    }
    const settingsOf = allSceneSettings(c.get('deps').db, game.id);
    const scenes = [
      ...stored.map((ref) => ({ ref, settings: settingsOf(ref.scene) })),
      ...files.map(({ id, rev, hash, settings }) => ({
        ref: { scene: id, rev, hash: hash! },
        settings: settingsOf(id, settings),
      })),
    ]
      .filter(({ settings }) => inOwnPool(settings))
      .map(({ ref, settings }) => ({ ...ref, ...sentFields(settings.fields) }))
      .sort((a, b) => a.scene.localeCompare(b.scene));
    return c.json({ scenes: forRequest(scenes, withFields) });
  })
  .get('/games/:gameId/scenes/:scene', async (c) => {
    const game = authorizedGame(c, 'game.play');
    const principal = requirePrincipal(c, ['user']);
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    const rawRev = c.req.query('rev');
    const hash = c.req.query('hash');
    if (
      !scene.success ||
      rawRev === undefined ||
      !/^[1-9][0-9]*$/.test(rawRev) ||
      !hash ||
      !/^[0-9a-f]{64}$/.test(hash)
    )
      throw new HttpError(400, 'invalid_request');
    const rev = Number(rawRev);
    if (!Number.isSafeInteger(rev)) throw new HttpError(400, 'invalid_request');
    const editor = canReadLiveScenes(c.get('deps'), game, principal);
    const build = c.req.query('build');
    const pool = editor
      ? undefined
      : await publishedScenePool(c.get('deps'), game, build, principal, c.req.header('x-ogm-scene-grant'));
    const index = pool?.refs.findIndex((ref) => ref.scene === scene.data) ?? -1;
    const head = editor ? await runtimeScene(c, game, scene.data) : pool?.heads[index];
    if (!head) throw new HttpError(404, 'scene_not_found');
    if (head.rev !== rev || (editor ? sha256Canonical(head.doc) : pool?.refs[index]?.hash) !== hash)
      throw new HttpError(409, 'scene_revision_changed');
    c.header('Cache-Control', 'private, no-store');
    const grant =
      !editor && build && canPlayBuild(c.get('deps'), game, principal, build)
        ? await issueGrant(c.get('deps'), game.id, build, principal.userId, c.req.raw.headers, 'player').catch(
            () => null,
          )
        : null;
    if (pool) {
      const suffix = grant ? `,"grant":${JSON.stringify(grant)}` : '';
      return c.body(`{"head":${pool.jsonHeads[index]}${suffix}}`, 200, {
        'Content-Type': 'application/json; charset=UTF-8',
      });
    }
    return c.json({ head, ...(grant ? { grant } : {}) });
  })
  .post('/games/:gameId/editor/scenes/:scene', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    if (!scene.success || !game.slug) throw new HttpError(400, 'invalid_request');
    await assertSceneAbsent(c, game, scene.data);
    let result;
    try {
      result = writeScene(c.get('deps').db, game.id, {
        doc: blankScene(game.slug, scene.data),
        baseRev: 0,
        author: creatorAuthor(principal.displayName),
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
    c.header('Cache-Control', 'private, no-store');
    return c.json(result.head, 201);
  })
  .get('/games/:gameId/editor/scenes/:scene', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    if (!scene.success) throw new HttpError(400, 'invalid_request');
    const store = await openableScene(c, game, scene.data);
    if (!store) throw new HttpError(404, 'scene_not_found');
    const target = await checkoutOf(c, game);
    let sprites: ReturnType<typeof spriteUrls> = {};
    let models: ReturnType<typeof modelUrls> = {};
    if (target) {
      try {
        const { lock } = await readGameLock(target.checkout, target.path);
        sprites = spriteUrls(c.req.param('gameId'), lock, usedAssets(store.head.doc));
        models = modelUrls(c.req.param('gameId'), lock);
      } catch {
        /* A game with no readable lock opens with no pictures; its tiles still show as outlines. */
      }
    }
    const last = store.log.at(-1);
    c.header('Cache-Control', 'private, no-store');
    return c.json({
      rev: store.head.rev,
      doc: store.head.doc,
      author: last?.author ?? null,
      sprites,
      models,
    });
  })
  .post('/games/:gameId/editor/scenes/:scene/revisions', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const scene = SceneIdSchema.safeParse(c.req.param('scene'));
    const body = SaveSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!scene.success || !body.success) throw new HttpError(400, 'invalid_request');
    const { doc, baseRev, label, replaces = baseRev } = body.data;
    const existing = await openableScene(c, game, scene.data);
    if (doc.scene !== scene.data || doc.game !== (existing?.head.doc.game ?? game.slug))
      throw new HttpError(400, 'invalid_request');
    if (!existing && baseRev !== 0) throw new HttpError(404, 'scene_not_found');
    if (!existing) await assertSceneAbsent(c, game, scene.data);
    let result;
    try {
      result = writeScene(c.get('deps').db, game.id, {
        doc,
        baseRev,
        author: creatorAuthor(principal.displayName),
        source: 'editor',
        label: label ?? '',
        now: new Date(),
        createOnly: !existing,
        replaces,
      });
    } catch (error) {
      if (
        error instanceof InvalidSceneError ||
        error instanceof SceneBaseUnavailableError ||
        error instanceof SceneAlreadyExistsError
      ) {
        throw new HttpError(409, 'scene_conflict');
      }
      throw error;
    }
    /* Somebody else, or another tab, changed the same pieces since. Saving again with this revision replaces them. */
    if (!result.ok) {
      const { rev } = readSceneHead(c.get('deps').db, game.id, scene.data)!;
      throw new HttpError(409, 'scene_changed', undefined, { rev });
    }
    if (!existing && !result.revision) throw new HttpError(400, 'invalid_request');
    c.header('Cache-Control', 'private, no-store');
    return c.json({
      rev: result.head.rev,
      doc: result.head.doc,
      saved: result.revision !== null,
    });
  });
