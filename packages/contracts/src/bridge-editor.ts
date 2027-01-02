import { z } from 'zod';

import { envelope, messageId } from './bridge-envelope.js';
import { editorLineSchema, lineIdSchema } from './editor-line.js';
import {
  arenaPlacementSchema,
  editorViewSchema,
  nowPlayingSchema,
  screenReportSchema,
  screenTrackSchema,
} from './game-editor.js';
import { poseSchema, targetRefSchema } from './game-runtime.js';
import { heldAnswerSchema, heldMessageSchema } from './held.js';
import { ringsAnswerSchema, ringsMessageSchema } from './rings.js';
import {
  pooledSchema,
  sceneCheckedSchema,
  sceneCheckSchema,
  sceneLoadedSchema,
  sceneStandingSchema,
  trailedSchema,
} from './scene-bridge.js';
import { SceneOpeningSchema } from './scene.js';

const cameraCommand = z
  .looseObject({
    mode: z.enum(['follow', 'free']).optional(),
    target: z.string().min(1).optional(),
    ...editorViewSchema.partial().shape,
  })
  .refine(({ mode, pan, zoom }) => mode ?? pan ?? zoom, { path: ['mode'], error: 'Needs a mode or a view' })
  .refine(({ pan, zoom }) => (pan === undefined) === (zoom === undefined), 'A view is pan and zoom');
const editorOperationResult = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true) }),
  z.looseObject({ ok: z.literal(false), reason: z.string().max(200) }),
]);
const testValues = z.record(z.string().max(64), z.unknown());
const share = z.number().min(0).max(1);

/** A picture of the game for its chat: small, so that it fits in one message of the bridge with its envelope. */
export const EDITOR_PICTURE_MAX_CHARS = 250_000;
/** The longest side of that picture, in pixels. */
export const EDITOR_PICTURE_SIDE = 768;
const pictureSchema = z.looseObject({
  /** Missing when the game has none to give: nothing was drawn, or it is in a room. */
  image: z
    .string()
    .max(EDITOR_PICTURE_MAX_CHARS)
    .regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u)
    .optional(),
});

/** How fast the game runs in a test. 0 stands still, and then `step` runs that many fixed steps. */
export const editorTimeSchema = z
  .looseObject({
    rate: z.union([z.literal(0), z.literal(0.25), z.literal(0.5), z.literal(1)]),
    step: z.number().int().min(1).max(60).optional(),
  })
  .refine(({ rate, step }) => step === undefined || rate === 0, 'Steps need rate 0');

/** What the editor asks of a game. Send one only to a build that lists its name in `ready.editor`. */
export const editorToGame = [
  envelope('editor.action', z.looseObject({ id: z.string().min(1).max(64) })),
  /** Open the selected revision in an editing session. The game owns how it renders the document. */
  envelope('editor.scene.load', SceneOpeningSchema),
  /** In live edit: the place the player stands in, as a scene. */
  envelope('editor.scene.here', z.looseObject({})),
  /** Look at the scene that is being drawn. Nothing in the game changes. */
  envelope('editor.scene.check', sceneCheckSchema),
  /** The way through the scene that was tried last. */
  envelope('editor.trail', z.looseObject({})),
  /** Draw once from the pool, only to show it. */
  envelope('editor.pool', z.looseObject({ seed: z.number().int().min(0).max(0x7fffffff) })),
  envelope(
    'editor.arena',
    z.looseObject({
      phase: z.enum(['edit', 'play', 'reset', 'close']),
      layout: z.array(arenaPlacementSchema).max(500),
      operationId: messageId.optional(),
      /** With `play`: every test value, set before the fight starts. */
      test: testValues.optional(),
    }),
  ),
  envelope('editor.select', z.looseObject({ ids: z.array(z.string()) })),
  /** Normalized 0..1 of the frame. */
  envelope('editor.pick', z.looseObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })),
  /** Ask the game to project a normalized frame point onto its editable surface. */
  envelope(
    'editor.project',
    z.looseObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), prefab: z.string().min(1).optional() }),
  ),
  envelope('editor.validatePlacement', z.looseObject({ prefab: z.string(), pose: poseSchema })),
  envelope('editor.hold', heldMessageSchema),
  /** The rings under what is selected, whole each time. None, and they are gone. */
  envelope('editor.rings', ringsMessageSchema),
  envelope('editor.track', screenTrackSchema),
  /**
   * Presence, not design state: any role may send it. `follow` tracks `target` (an entity id; the game's
   * default player when absent); `free` is the editor pan/zoom. Edit mode only; play mode keeps the play rig.
   * `pan` and `zoom` are the Hand tool's whole `EditorView`, for a build that names `camera`: edit mode outside a room.
   * Send them without a mode, which would change the game's camera too.
   */
  envelope('editor.camera', cameraCommand),
  /** Every test value of the manifest's `editor.test`, during a fight or a run. Never in a room. */
  envelope('editor.test', z.looseObject({ values: testValues })),
  envelope('editor.time', editorTimeSchema),
  /** Remember this moment, for `editor.start`. */
  envelope('editor.mark', z.looseObject({})),
  /** Start from the marked moment, or put the player at a point of the frame. */
  envelope('editor.start', z.looseObject({ at: z.union([z.literal('mark'), z.looseObject({ x: share, y: share })]) })),
  /** These lines, or without ids all of them, those on screen first. */
  envelope('editor.lines', z.looseObject({ ids: z.array(lineIdSchema).max(1_000).optional() })),
  /** Show this line where a player would read it. Only while the game is edited. */
  envelope('editor.line.show', z.looseObject({ id: lineIdSchema })),
  /** The game as it is drawn now, all of its frame. It changes nothing and holds nobody's input. Never in a room. */
  envelope('editor.picture', z.looseObject({})),
] as const;

/** What a game answers its editor. */
export const gameToEditor = [
  envelope('editor.scene.loaded', sceneLoadedSchema),
  envelope('editor.scene.standing', sceneStandingSchema),
  envelope('editor.scene.checked', sceneCheckedSchema),
  envelope('editor.pooled', pooledSchema),
  envelope('editor.trailed', trailedSchema),
  envelope('editor.picked', z.looseObject({ targets: z.array(targetRefSchema) })),
  envelope('editor.arenaApplied', z.looseObject({ phase: z.enum(['reset', 'close']), operationId: messageId })),
  envelope('editor.arenaInterrupted', z.looseObject({ recovered: z.boolean() })),
  envelope('editor.projected', z.looseObject({ position: z.tuple([z.number(), z.number(), z.number()]).nullable() })),
  envelope('editor.placement', editorOperationResult),
  envelope('editor.held', heldAnswerSchema),
  envelope('editor.ringsDrawn', ringsAnswerSchema),
  envelope('editor.screen', screenReportSchema),
  envelope('editor.playing', nowPlayingSchema),
  envelope('editor.marked', editorOperationResult),
  envelope('editor.started', editorOperationResult),
  envelope('editor.linesFound', z.looseObject({ lines: z.array(editorLineSchema).max(1_000) })),
  envelope('editor.line.shown', editorOperationResult),
  envelope('editor.pictured', pictureSchema),
] as const;
