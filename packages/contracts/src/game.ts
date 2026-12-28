import { z } from 'zod';

import { gameAppAbilitiesSchema } from './app-abilities.js';
import { editorCategoriesSchema, editorDeclSchema } from './editor-categories.js';
import { editorPanelSchema, gamePaletteSchema } from './game-editor.js';
import {
  assetBudgetsSchema,
  compatibleManifestField,
  gameCreditsSchema,
  gameMenusSchema,
  gameModesSchema,
  gameOptionsSchema,
  gameScreensSchema,
  gameStartSchema,
  scenarioNameSchema,
  uiLibraryPathSchema,
  wasmRuntimeSchema,
} from './game-manifest-fields.js';
import { viewIdSchema } from './input.js';
import { gameInputSchema } from './game-input.js';
import { builtRoomManifestFields, roomManifestFields } from './net.js';
import { importedSaveManifestFields } from './imported-saves.js';
import { manifestOverridesSchema } from './manifest-overrides.js';
import { ownedDataSchema } from './owned-data.js';
import { portableManifestSchema } from './portable.js';

export * from './editor-categories.js';
export * from './editor-check.js';
export * from './thing.js';
export { validateValue, type ValueValidationResult } from './editor-value.js';
export * from './game-editor.js';
export { gameInputSchema } from './game-input.js';
export { gameStartSchema, type GameStart } from './game-manifest-fields.js';
export {
  backScreens,
  compatibleManifestField,
  GAME_BUILD_MAX_ARCHIVE_ENTRIES,
  GAME_DESCRIPTION_MAX_LENGTH,
  gameDescriptionSchema,
  gameMenusSchema,
  SCENARIO_NAME,
  scenarioNameSchema,
  uiLibraryPathSchema,
  wasmRuntimeSchema,
} from './game-manifest-fields.js';
export {
  hudModelSchema,
  type HudModel,
  type MultiplayerHooks,
  type MultiplayerHooksV2,
  type Snapshot,
} from './game-multiplayer.js';
export {
  poseSchema,
  targetRefSchema,
  type GameInstance,
  type GameModule,
  type GameWorker,
  type GmTestHooks,
  type HostApi,
  type PlacementResult,
  type PlayerSettings,
  type Pose,
  type QaInvariant,
  type SaveData,
  type ScenarioStart,
  type TargetRef,
  type Viewport,
} from './game-runtime.js';
export type { HeldAnswer, HeldEnd, HeldMessage, HeldMove, HeldState, HeldThing } from './held.js';
export { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from './owned-data.js';
export type { TextEntryOptions } from './portable.js';
/* Manifest strings are rendered as text by consumers (A4 §4 rule 3); caps keep them bounded. */
const title = z.string().min(1).max(80);

/** A4 §6 `core.manifest` fields plus the B7 §3 minimum additions. */
export const gameManifestSchema = z.looseObject({
  /** Omit for games that do not declare WebAssembly requirements. */
  wasmRuntime: wasmRuntimeSchema.optional(),
  /** Optional game-declared developer panels; unsupported panels stay hidden. */
  editorPanels: z.array(editorPanelSchema).max(6).optional(),
  /** The categories the Editor v2 host draws for this game. Its chrome (#3013) replaces `editorPanels`. */
  editorCategories: editorCategoriesSchema.optional(),
  editor: editorDeclSchema.optional(),
  id: z.string().min(1).max(64),
  /** Semver range of the SDK the game targets. */
  sdk: z.string().min(1).max(64),
  title,
  /** A request for player-supplied data; authorization and storage remain under host control. */
  ownedData: ownedDataSchema.optional(),
  /** Genre names displayed as icons in the games library. */
  genres: z.array(z.string().min(1).max(32)).max(4).optional(),
  /** Historical manifests may contain up to 160 characters; new publications use gameDescriptionSchema. */
  description: z.string().min(1).max(160).optional(),
  /** The lines the game wrote itself for its credits page. */
  credits: gameCreditsSchema.optional(),
  /** Extra tag names (vibe, art, world, players) shown as chips on the detail view. */
  tags: z.array(z.string().min(1).max(32)).max(8).optional(),
  /** Build-relative logo image under media/, displayed over game artwork. */
  logo: z
    .string()
    .regex(/^media\/[a-zA-Z0-9_-]+\.(png|webp|svg)$/u)
    .optional(),
  /** Build-relative entry for the game's component gallery, emitted from design/ui-library.json. */
  uiLibrary: uiLibraryPathSchema.optional(),
  /** Artwork already contains the game title; no separate logo is needed. */
  logoInArt: z.boolean().optional(),
  menus: gameMenusSchema.optional(),
  /** Build-relative source images used while this game loads. */
  loading: z
    .looseObject({
      portrait: z
        .string()
        .regex(/^media\/[a-zA-Z0-9_-]+\.(png|webp|avif)$/u)
        .optional(),
      landscape: z.string().regex(/^media\/[a-zA-Z0-9_-]+\.(png|webp|avif)$/u),
    })
    .optional(),
  /** Build-relative track the app plays while this game loads; without one it plays its title music. */
  loadingMusic: z
    .string()
    .regex(/^media\/[a-zA-Z0-9_-]+\.mp3$/u)
    .optional(),
  /** Optional build-time pin for the one HTTP(S) host origin allowed to frame this game. */
  hostOrigin: z
    .string()
    .regex(/^https?:\/\/[^/?#@]+$/u)
    .url()
    .optional(),
  /** Opt in only when every source of game randomness uses the host seeded RNG. */
  deterministic: z.literal(true).optional(),
  inputs: gameInputSchema,
  presentation: z.looseObject({
    orientation: z.enum(['landscape', 'portrait', 'any']),
    minLogical: z.looseObject({ w: z.number().positive(), h: z.number().positive() }),
    fit: z.enum(['responsive', 'fixed']),
  }),
  view: viewIdSchema,
  dimension: z.enum(['2d', '3d']),
  capabilities: z.array(z.string()),
  palette: gamePaletteSchema,
  tools: z.array(z.enum(['select', 'place', 'brush', 'sculpt', 'erase', 'path'])),
  gizmos: z.record(z.string(), z.array(z.enum(['translate', 'rotateYaw', 'elevate', 'splinePoints']))),
  grid: z.looseObject({ size: z.number().positive(), units: z.string().max(16) }).optional(),
  playLabel: z.string().min(1).max(80).optional(),
  /** Keyboard code to action mappings exposed to the shared controls menu. */
  controlBindings: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
  /** Extra game hotkeys that the shared menu must not reassign. */
  controlReservedKeys: z.array(z.string().min(1).max(64)).max(64).optional(),
  /** Optional game-specific settings presented by the shared menu. */
  gameOptions: gameOptionsSchema.optional(),
  /** Playable modes and the exact game text tapped, `>`-separated, to start each; `gm qa playtest` plays every one. */
  modes: gameModesSchema.optional(),
  /** How a player starts the game; without it the first mode's or the play area's tap path counts. */
  start: gameStartSchema.optional(),
  /**
   * Screens other than the title and live play that no mode path passes through (an online lobby, settings, results),
   * each with the game text tapped from the title to reach it. The Back check walks them.
   */
  screens: gameScreensSchema.optional(),
  /** The scenarios the build declares (`GameModule.scenarios`); the SDK fills them in its `ready` handshake. */
  scenarios: z.array(scenarioNameSchema).max(64).optional(),
  saves: z.boolean(),
  /** Enables player-selected manual save slots in addition to the automatic save. */
  manualSaveSlots: z.boolean().optional(),
  /**
   * The save schema version this build writes and, when the game migrates, the one older version it still reads.
   * The SDK fills both from the mounted instance in its `ready` handshake, so a build's `manifest.json` need not
   * declare them; the host reads them to judge stored slots before it offers Load.
   */
  saveSchema: z.number().int().nonnegative().optional(),
  migratesFrom: z.number().int().nonnegative().optional(),
  ...importedSaveManifestFields,
  ...roomManifestFields,
  assetBudgets: assetBudgetsSchema.nullish(),
  portable: portableManifestSchema.optional(),
  overrides: manifestOverridesSchema,
  appAbilities: gameAppAbilitiesSchema.optional(),
});
export type GameManifest = z.infer<typeof gameManifestSchema>;

/** Compiled manifests may have been emitted before these source fields were typed. */
export const builtGameManifestSchema = gameManifestSchema.extend({
  /** A core that predates the field never checked it, and a bad declaration must not stop the game from loading. */
  editorCategories: compatibleManifestField(gameManifestSchema.shape.editorCategories),
  editor: compatibleManifestField(gameManifestSchema.shape.editor),
  start: compatibleManifestField(gameManifestSchema.shape.start),
  credits: compatibleManifestField(gameManifestSchema.shape.credits),
  ...builtRoomManifestFields,
  assetBudgets: compatibleManifestField(gameManifestSchema.shape.assetBudgets),
  portable: compatibleManifestField(gameManifestSchema.shape.portable),
  appAbilities: compatibleManifestField(gameManifestSchema.shape.appAbilities),
});

export const gameSchemas = {
  'game.v1': gameManifestSchema,
} satisfies Record<'game.v1', z.ZodType>;
