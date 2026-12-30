import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { SceneFieldsSchema, SceneIdSchema } from '@ogm/contracts';
import { restoredScene, SceneBaseUnavailableError } from '@ogm/design-log';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { authorizedGame } from '../games/authorize.js';
import { listSceneDocs, sceneSummary, type CommittedScene } from '../scenery/source.js';
import { sceneGameSlugs } from './identity.js';
import {
  allSceneSettings,
  decideScene,
  listedScene,
  recordSceneCheck,
  sceneSettings,
  SceneSettingsChangedError,
} from './settings.js';
import { checkoutOf, freeSceneId, openableScene, sharedScene } from './shared.js';
import { blankScene, creatorAuthor, listScenes, writeScene, type SceneStore } from './store.js';

const Name = z.string().trim().max(60);
/* Every entry of a pool list carries its scene's values, and the whole list goes to the game in one message. */
const Fields = SceneFieldsSchema.refine((fields) => JSON.stringify(fields).length <= 4000, 'Too many values');
const Rev = z.number().int().positive();
const NewSceneBody = z.strictObject({ name: Name.default(''), from: SceneIdSchema.optional() });
const DecisionBody = z.strictObject({
  name: Name.optional(),
  fields: Fields.optional(),
  inPool: z.boolean().optional(),
  deleted: z.boolean().optional(),
  /** The settings the creator started from. */
  seen: z.strictObject({ name: Name.optional(), fields: Fields, inPool: z.boolean() }).optional(),
});
const CheckBody = z.strictObject({ rev: Rev, fields: Fields, refused: z.string().min(1).max(200).nullable() });
const RestoreBody = z.strictObject({ rev: Rev });

function sceneParam(c: Context<ApiBindings>): string {
  const scene = SceneIdSchema.safeParse(c.req.param('scene'));
  if (!scene.success) throw new HttpError(400, 'invalid_request');
  return scene.data;
}

/** A scene somebody has saved: one that is only an agent's empty start isn't in the list either. */
function saved(store: SceneStore | undefined): SceneStore {
  if (!store?.log.length) throw new HttpError(404, 'scene_not_found');
  return store;
}

/** The creator's scenes in the editor: the list, what they decided about each one, and its history (#3020). */
export const editorSceneRoutes = new Hono<ApiBindings>()
  .get('/games/:gameId/editor/scenes', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const target = await checkoutOf(c, game);
    const { db } = c.get('deps');
    c.header('Cache-Control', 'private, no-store');
    const files = target
      ? await listSceneDocs(target.checkout, target.path, sceneGameSlugs(db, game)).catch(() => undefined)
      : undefined;
    /* The shared scene history remains available while the repository checkout is offline. */
    const shared = listScenes(db, game.id);
    if (!files && shared.length === 0) throw new HttpError(404, 'scenery_source_unavailable');
    const ids = new Set(shared.map((scene) => scene.id));
    const settingsOf = allSceneSettings(db, game.id);
    const scenes = [...shared, ...(files ?? []).filter((scene) => !ids.has(scene.id))]
      .map(({ settings, ...scene }: CommittedScene) => ({ scene, settings: settingsOf(scene.id, settings) }))
      .filter(({ settings }) => !settings.deleted)
      .map(({ scene, settings }) => listedScene(scene, settings))
      .sort((a, b) => a.id.localeCompare(b.id));
    return c.json({ scenes });
  })
  /* A new scene, or a copy of one, starts as a draft: nothing reaches the pool until the creator puts it there. */
  .post('/games/:gameId/editor/scenes', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const { name, from } = await parseBody(c, NewSceneBody);
    if (!game.slug) throw new HttpError(400, 'invalid_request');
    const { db } = c.get('deps');
    const source = from === undefined ? undefined : saved(await openableScene(c, game, from)).head.doc;
    const scene = await freeSceneId(c, game);
    const head = db.transaction(() => {
      const result = writeScene(db, game.id, {
        doc: source ? { ...source, game: game.slug!, scene } : blankScene(game.slug!, scene),
        baseRev: 0,
        author: creatorAuthor(principal.displayName),
        source: 'editor',
        label: source ? 'Copy' : 'New scene',
        now: new Date(),
        createOnly: true,
      });
      if (!result.ok || !result.revision) throw new HttpError(409, 'scene_conflict');
      const fields = from === undefined ? {} : sceneSettings(db, game.id, from).fields;
      decideScene(db, game.id, scene, { name, fields, inPool: false });
      return result.head;
    });
    c.header('Cache-Control', 'private, no-store');
    return c.json(head, 201);
  })
  .patch('/games/:gameId/editor/scenes/:scene', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const scene = sceneParam(c);
    const { seen, ...decision } = await parseBody(c, DecisionBody);
    const { log } = saved(await (decision.deleted === false ? sharedScene : openableScene)(c, game, scene));
    let settings;
    try {
      settings = decideScene(c.get('deps').db, game.id, scene, decision, seen);
    } catch (error) {
      if (error instanceof SceneSettingsChangedError) throw new HttpError(409, 'scene_settings_changed');
      throw error;
    }
    c.header('Cache-Control', 'private, no-store');
    return c.json(listedScene(sceneSummary(scene, log), settings));
  })
  /* The editor asked the running game about this revision. Only an answer about what is saved now counts. */
  .put('/games/:gameId/editor/scenes/:scene/check', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const scene = sceneParam(c);
    const check = await parseBody(c, CheckBody);
    const { head, log } = saved(await openableScene(c, game, scene));
    const settings = head.rev === check.rev ? recordSceneCheck(c.get('deps').db, game.id, scene, check) : undefined;
    if (!settings) throw new HttpError(409, 'scene_revision_changed');
    c.header('Cache-Control', 'private, no-store');
    return c.json(listedScene(sceneSummary(scene, log), settings));
  })
  .get('/games/:gameId/editor/scenes/:scene/history', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const { log } = saved(await openableScene(c, game, sceneParam(c)));
    c.header('Cache-Control', 'private, no-store');
    return c.json({
      revisions: log
        .map(({ rev, author, label, createdAt, changes }) => ({
          rev,
          author,
          label,
          createdAt,
          changes: changes.length,
        }))
        .reverse(),
    });
  })
  /* Going back is one more revision, so the way forward again is in the history too. */
  .post('/games/:gameId/editor/scenes/:scene/restore', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const scene = sceneParam(c);
    const { rev } = await parseBody(c, RestoreBody);
    const { head, log } = saved(await openableScene(c, game, scene));
    let result;
    try {
      result = writeScene(c.get('deps').db, game.id, {
        doc: restoredScene(head, log, rev),
        baseRev: head.rev,
        author: creatorAuthor(principal.displayName),
        source: 'editor',
        label: `Back to revision ${rev}`,
        now: new Date(),
      });
    } catch (error) {
      if (error instanceof SceneBaseUnavailableError) throw new HttpError(409, 'scene_revision_unavailable');
      throw error;
    }
    if (!result.ok) throw new HttpError(409, 'scene_conflict');
    c.header('Cache-Control', 'private, no-store');
    return c.json({ rev: result.head.rev, doc: result.head.doc });
  });
