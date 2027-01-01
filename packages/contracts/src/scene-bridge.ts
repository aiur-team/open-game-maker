import { z } from 'zod';

import { messageId } from './bridge-envelope.js';
import { sceneHereSchema } from './scene-here.js';
import { SceneEntrySchema, SceneHeadSchema, SceneRefSchema } from './scene.js';

/** The SDK's own answer to `editor.scene.load` when no hook ran. Every other reason is the game's. */
export const SCENE_LOADING_UNAVAILABLE = 'Scene loading is unavailable';

/** What a game asks about its scenes: the list of its pool, or one revision. */
export const sceneRequestSchema = z.union([
  /** `fields` asks for each scene's values too. Only a host with the `scenes.fields` capability knows it. */
  z.strictObject({ requestId: messageId, kind: z.literal('list'), fields: z.literal(true).optional() }),
  z.strictObject({ requestId: messageId, kind: z.literal('read'), ref: SceneRefSchema }),
]);

export const sceneResultSchema = z.union([
  z.strictObject({
    requestId: messageId,
    ok: z.literal(true),
    kind: z.literal('list'),
    scenes: z.array(SceneEntrySchema),
  }),
  z.strictObject({ requestId: messageId, ok: z.literal(true), kind: z.literal('read'), head: SceneHeadSchema }),
  z.strictObject({ requestId: messageId, ok: z.literal(false) }),
]);

/** The game's answer to `editor.scene.load`. With `ok`, `refused` says why the scene may not go into its pool. */
export const sceneLoadedSchema = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true), refused: z.string().min(1).max(200).optional() }),
  z.looseObject({ ok: z.literal(false), reason: z.string().max(200) }),
]);

/** The game's answer to `editor.scene.here`. No `here`: the player stands nowhere that is a place. */
export const sceneStandingSchema = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true), here: sceneHereSchema.optional() }),
  z.looseObject({ ok: z.literal(false), reason: z.string().max(200) }),
]);
