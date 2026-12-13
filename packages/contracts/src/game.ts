import { z } from 'zod';

import { editorPanelSchema, gamePaletteSchema } from './game-editor.js';
import {
  gameMenusSchema,
  gameModesSchema,
  gameOptionsSchema,
  gameScreensSchema,
  scenarioNameSchema,
  wasmRuntimeSchema,
} from './game-manifest-fields.js';
import { controlSetSchema, MAX_PLAYERS, touchIconSchema, viewIdSchema } from './input.js';
import { netManifestSchema } from './net.js';
import { ownedDataSchema } from './owned-data.js';
import { portableManifestSchema } from './portable.js';

export {
  arenaEnemySchema,
  arenaPlacementSchema,
  CONTROL_ID_PATTERN,
  controlDeclSchema,
  editorActionSchema,
  editorPanelSchema,
  selectorSchema,
  widgetSchema,
  type ArenaPlacement,
  type ArenaUpdate,
  type ControlDecl,
  type EditorAction,
  type Selector,
  type Widget,
} from './game-editor.js';
export {
  backScreens,
  GAME_DESCRIPTION_MAX_LENGTH,
  gameDescriptionSchema,
  gameMenusSchema,
  SCENARIO_NAME,
  scenarioNameSchema,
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
export { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from './owned-data.js';
export type { TextEntryOptions } from './portable.js';

/* Manifest strings are rendered as text by consumers (A4 §4 rule 3); caps keep them bounded. */
const title = z.string().min(1).max(80);

export const uiLibraryPathSchema = z
  .string()
  .max(1024)
  .regex(/^ui-library\/(?!\.)[^/\\?#%\p{Cc}]+\.html$/u);

export const GAME_BUILD_MAX_ARCHIVE_ENTRIES = 20_000;

/** A4 §6 `core.manifest` fields plus the B7 §3 minimum additions. */
export const gameManifestSchema = z.looseObject({
  /** Omit for games that do not declare WebAssembly requirements. */
  wasmRuntime: wasmRuntimeSchema.optional(),
  /** Optional game-declared developer panels; unsupported panels stay hidden. */
  editorPanels: z.array(editorPanelSchema).max(6).optional(),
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
  inputs: z.looseObject({
    actions: z.record(z.string().min(1).max(32), z.enum(['button', 'axis', 'stick'])),
    /** Self-drawn controller overlays are forbidden. */
    touch: z.never().optional(),
    /** Named screen or context control sets, selected through host.controls. */
    controls: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), controlSetSchema).optional(),
    /** The icon each host touch button shows; an undeclared button gets one picked from its action's name. */
    icons: z.record(z.string().min(1).max(32), touchIconSchema).optional(),
    /** Gameplay touch buttons grouped at the left and right edges, in display order. */
    touchGroups: z
      .object({ left: z.array(z.string().min(1).max(32)).max(2), right: z.array(z.string().min(1).max(32)).max(2) })
      .optional(),
  }),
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
  /** Netcode v2 (`net.ts`). Absent means host authority, which is every build written before v2. */
  net: netManifestSchema.optional(),
  /** Maximum player count declared by the game. */
  maxPlayers: z.number().int().min(1).max(MAX_PLAYERS).optional(),
  assetBudgets: z
    .looseObject({
      /** Per-group download budgets in bytes, as read by the asset builder. */
      lazy: z
        .record(
          z.string(),
          z
            .looseObject({
              mobile: z.number().nonnegative().nullish(),
              desktop: z.number().nonnegative().nullish(),
            })
            .nullable(),
        )
        .nullish(),
    })
    .nullish(),
  portable: portableManifestSchema.optional(),
  overrides: z.looseObject({
    aliases: z.record(z.string(), z.string()),
    retired: z.array(z.string()),
    migrate: z.array(z.string()).optional(),
  }),
});
export type GameManifest = z.infer<typeof gameManifestSchema>;

/** Ignore unsupported values for fields that were previously loose in pinned builds. */
export function compatibleManifestField<T extends z.ZodType>(schema: T) {
  const field = z.unknown().transform((value) => schema.safeParse(value).data);
  field._zod.toJSONSchema = () => ({});
  return field.optional();
}

/** Compiled manifests may have been emitted before these source fields were typed. */
export const builtGameManifestSchema = gameManifestSchema.extend({
  maxPlayers: compatibleManifestField(gameManifestSchema.shape.maxPlayers),
  assetBudgets: compatibleManifestField(gameManifestSchema.shape.assetBudgets),
  portable: compatibleManifestField(gameManifestSchema.shape.portable),
});

export const gameSchemas = {
  'game.v1': gameManifestSchema,
} satisfies Record<'game.v1', z.ZodType>;
