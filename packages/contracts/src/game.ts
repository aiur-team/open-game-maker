import { z } from 'zod';

import type { Patch } from './bridge.js';
import type { ActionFrame, ActionValue, ControlsLayout, Insets, TouchIcon, Vec3 } from './input.js';
import { controlSetSchema, MAX_PLAYERS, touchIconSchema, vec3Schema, viewIdSchema } from './input.js';
import { netManifestSchema } from './net.js';
import type { SceneHead, SceneRef } from './scene.js';
import { ownedDataSchema } from './owned-data.js';
import { portableManifestSchema, type TextEntryOptions } from './portable.js';

export { ownedDataPathSchema, ownedDataSchema, type OwnedDataDeclaration } from './owned-data.js';
export type { TextEntryOptions } from './portable.js';

/* Manifest strings are rendered as text by consumers (A4 §4 rule 3); caps keep them bounded. */
const title = z.string().min(1).max(80);
const label = z.string().min(1).max(200);
const help = z.string().max(200);

export const poseSchema = z.looseObject({
  position: vec3Schema,
  rotationY: z.number().optional(),
});
export type Pose = z.infer<typeof poseSchema>;

export const targetRefSchema = z.looseObject({
  id: z.string().min(1),
  kind: z.enum(['entity', 'control', 'tile']),
  bounds: z.looseObject({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
});
export type TargetRef = z.infer<typeof targetRefSchema>;

export const hudModelSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));
export type HudModel = z.infer<typeof hudModelSchema>;

export const selectorSchema = z.looseObject({
  tag: z.string().optional(),
  prefab: z.string().optional(),
  ids: z.array(z.string()).optional(),
  where: z.record(z.string(), z.unknown()).optional(),
});
export type Selector = z.infer<typeof selectorSchema>;

export type Widget =
  | { kind: 'slider'; min: number; max: number; step?: number; unit?: string }
  | { kind: 'toggle' }
  | {
      kind: 'choice';
      options: { value: string; label: string; icon?: string }[];
    }
  | { kind: 'color'; palette?: string[] }
  | {
      kind: 'count';
      min: number;
      max: number;
      semantics: 'param' | 'instances';
      prefab?: string;
    }
  | { kind: 'text'; maxLength: number }
  | { kind: 'asset'; assetKind: 'animation' | 'music' | 'sfx'; rigId?: string }
  | { kind: 'place'; prefab: string }
  | { kind: 'path' }
  | { kind: 'tilemap'; tileset: string }
  | { kind: 'rule'; template: string; slots: Record<string, Widget> }
  | { kind: 'custom'; renderer: 'game-overlay'; id: string };

/** A4 §6 widget vocabulary plus B7 §3 `count.semantics`. */
export const widgetSchema: z.ZodType<Widget> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.looseObject({
      kind: z.literal('slider'),
      min: z.number(),
      max: z.number(),
      step: z.number().positive().optional(),
      unit: z.string().max(16).optional(),
    }),
    z.looseObject({ kind: z.literal('toggle') }),
    z.looseObject({
      kind: z.literal('choice'),
      options: z
        .array(
          z.looseObject({
            value: z.string(),
            label,
            icon: z.string().max(200).optional(),
          }),
        )
        .min(1),
    }),
    z.looseObject({
      kind: z.literal('color'),
      palette: z.array(z.string()).optional(),
    }),
    z.looseObject({
      kind: z.literal('count'),
      min: z.number().int(),
      max: z.number().int(),
      semantics: z.enum(['param', 'instances']),
      prefab: z.string().min(1).max(200).optional(),
    }),
    z.looseObject({
      kind: z.literal('text'),
      maxLength: z.number().int().positive(),
    }),
    z.looseObject({
      kind: z.literal('asset'),
      assetKind: z.enum(['animation', 'music', 'sfx']),
      rigId: z.string().min(1).max(200).optional(),
    }),
    z.looseObject({ kind: z.literal('place'), prefab: z.string().min(1) }),
    z.looseObject({ kind: z.literal('path') }),
    z.looseObject({ kind: z.literal('tilemap'), tileset: z.string().min(1) }),
    z.looseObject({
      kind: z.literal('rule'),
      template: z.string().max(200),
      slots: z.record(z.string(), widgetSchema),
    }),
    z.looseObject({
      kind: z.literal('custom'),
      renderer: z.literal('game-overlay'),
      id: z.string().min(1),
    }),
  ]),
);

/** Stable forever, dotted lowercase: `enemy.color`. */
export const CONTROL_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;

/** A4 §6 control, with B7 §3 scopes and without `aliases` (B7 §2 dropped NL synonyms). */
export const controlDeclSchema = z.looseObject({
  id: z.string().max(64).regex(CONTROL_ID_PATTERN),
  label,
  icon: z.string().max(200).optional(),
  help: help.optional(),
  group: z.string().max(200).optional(),
  scope: z.union([z.enum(['global', 'instance', 'prefab']), z.looseObject({ selector: selectorSchema })]),
  /** JSON pointer into the design doc, relative to each target. */
  path: z.string().regex(/^(\/([^~/]|~[01])*)+$/),
  widget: widgetSchema,
  default: z.unknown(),
  tier: z.enum(['basic', 'advanced']).optional(),
});
export type ControlDecl = z.infer<typeof controlDeclSchema>;

/** Menu, pause and countdown screens a trailer must not show, besides elements marked `data-gm-menu`. */
export const gameMenusSchema = z.strictObject({
  /** CSS selectors of menu elements; a visible match marks the frame as a menu. */
  selectors: z.array(z.string().min(1).max(256)).max(32).optional(),
  /** `location.pathname` or `location.hash` values that are menu screens. */
  routes: z.array(z.string().min(1).max(256)).max(32).optional(),
});

/** A scenario's name: `wave-3`, or grouped as `town/lantern-dusk`. It travels in a URL as `?scenario=`. */
export const SCENARIO_NAME = /^[a-z0-9][a-z0-9_-]{0,63}(?:\/[a-z0-9][a-z0-9_-]{0,63})?$/u;
export const scenarioNameSchema = z.string().regex(SCENARIO_NAME);

/** Maximum description length for the two-line games list. */
export const GAME_DESCRIPTION_MAX_LENGTH = 30;
export const gameDescriptionSchema = z
  .string()
  .min(1)
  .max(GAME_DESCRIPTION_MAX_LENGTH)
  .regex(/^[^\r\n]+$/u);

/** Browser features a WebAssembly build needs before it starts downloading its engine. */
export const wasmRuntimeSchema = z.strictObject({
  family: z.enum(['wasm', 'emscripten', 'teavm']),
  features: z
    .array(z.enum(['simd', 'bulk-memory']))
    .max(2)
    .optional(),
  threads: z.boolean().optional(),
  webgl: z.boolean().optional(),
  webgl2: z.boolean().optional(),
});

/** A4 §6 `core.manifest` fields plus the B7 §3 minimum additions. */
/** A game-declared editor action runs transiently and never enters its design document. */
export const editorActionSchema = z.looseObject({
  id: z.string().max(64).regex(CONTROL_ID_PATTERN),
  label,
  group: z.string().max(200).optional(),
});
export type EditorAction = z.infer<typeof editorActionSchema>;

/** A transient arena layout. `data` belongs to the game and is never interpreted by the host. */
export const arenaEnemySchema = z.looseObject({
  id: z.string().min(1).max(64),
  label,
  data: z.unknown().optional(),
});
export const arenaPlacementSchema = z.looseObject({
  id: z.string().min(1).max(64),
  enemy: z.string().min(1).max(64),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  data: z.unknown().optional(),
});
export type ArenaPlacement = z.infer<typeof arenaPlacementSchema>;
export type ArenaUpdate = { phase: 'edit' | 'play' | 'reset' | 'close'; layout: ArenaPlacement[] };

export const editorPanelSchema = z.looseObject({
  id: z.enum(['map', 'arena', 'visuals', 'characters', 'tuning', 'audio']),
  controls: z.array(z.string().regex(CONTROL_ID_PATTERN)).max(100),
  arena: z
    .object({
      enemies: z
        .array(arenaEnemySchema)
        .min(1)
        .max(100)
        .refine(
          (enemies) => new Set(enemies.map((enemy) => enemy.id)).size === enemies.length,
          'Enemy IDs must be unique',
        ),
    })
    .optional(),
  actions: z.array(editorActionSchema).max(100).optional(),
});

export const uiLibraryPathSchema = z
  .string()
  .max(1024)
  .regex(/^ui-library\/(?!\.)[^/\\?#%\p{Cc}]+\.html$/u);

export const GAME_BUILD_MAX_ARCHIVE_ENTRIES = 20_000;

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
      .object({
        left: z.array(z.string().min(1).max(32)).max(2),
        right: z.array(z.string().min(1).max(32)).max(2),
      })
      .optional(),
  }),
  presentation: z.looseObject({
    orientation: z.enum(['landscape', 'portrait', 'any']),
    minLogical: z.looseObject({
      w: z.number().positive(),
      h: z.number().positive(),
    }),
    fit: z.enum(['responsive', 'fixed']),
  }),
  view: viewIdSchema,
  dimension: z.enum(['2d', '3d']),
  capabilities: z.array(z.string()),
  palette: z.looseObject({
    categories: z.array(
      z.looseObject({
        id: z.string().min(1),
        label,
        kind: z.enum(['items', 'tools', 'panel']),
      }),
    ),
    items: z.array(
      z.looseObject({
        prefab: z.string().min(1),
        label,
        thumbnail: z.string().optional(),
        /** Short creator-facing descriptor, such as "easy" or "tough". */
        tag: z.string().min(1).max(32).optional(),
        aiGenerated: z.boolean().optional(),
        madeByGameMaker: z.boolean().optional(),
        hint: help.optional(),
        category: z.string().min(1),
      }),
    ),
  }),
  tools: z.array(z.enum(['select', 'place', 'brush', 'sculpt', 'erase', 'path'])),
  gizmos: z.record(z.string(), z.array(z.enum(['translate', 'rotateYaw', 'elevate', 'splinePoints']))),
  grid: z.looseObject({ size: z.number().positive(), units: z.string().max(16) }).optional(),
  playLabel: z.string().min(1).max(80).optional(),
  /** Keyboard code to action mappings exposed to the shared controls menu. */
  controlBindings: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
  /** Extra game hotkeys that the shared menu must not reassign. */
  controlReservedKeys: z.array(z.string().min(1).max(64)).max(64).optional(),
  /** Optional game-specific settings presented by the shared menu. */
  gameOptions: z
    .array(
      z.union([
        z.looseObject({
          id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
          label,
          kind: z.literal('toggle'),
          default: z.boolean(),
        }),
        z
          .looseObject({
            id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
            label,
            kind: z.literal('choice'),
            default: z.string().max(64),
            choices: z
              .array(z.looseObject({ value: z.string().max(64), label }))
              .min(1)
              .max(20),
          })
          .refine(
            (option) =>
              option.choices.some((choice) => choice.value === option.default) &&
              new Set(option.choices.map((choice) => choice.value)).size === option.choices.length,
            'Choice values must be unique and include the default',
          ),
        z
          .looseObject({
            id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
            label,
            kind: z.literal('number'),
            default: z.number(),
            min: z.number(),
            max: z.number(),
            step: z.number().positive(),
          })
          .refine(
            (option) =>
              option.min <= option.max &&
              option.default >= option.min &&
              option.default <= option.max &&
              Math.abs(
                (option.default - option.min) / option.step - Math.round((option.default - option.min) / option.step),
              ) < 1e-9,
            'Number default must be within bounds and aligned to step',
          ),
      ]),
    )
    .max(20)
    .refine(
      (options) => new Set(options.map((option) => option.id)).size === options.length,
      'Option IDs must be unique',
    )
    .optional(),
  /** Playable modes and the exact game text tapped, `>`-separated, to start each; `gm qa playtest` plays every one. */
  modes: z
    .array(
      z.looseObject({
        id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        label,
        tap: z
          .string()
          .min(1)
          .max(200)
          .refine((tap) => tap.split('>').every((text) => text.trim() !== ''), 'Tap path has an empty step'),
      }),
    )
    .min(1)
    .max(12)
    .refine((modes) => new Set(modes.map((mode) => mode.id)).size === modes.length, 'Mode IDs must be unique')
    .optional(),
  /**
   * Screens other than the title and live play that no mode path passes through (an online lobby, settings, results),
   * each with the game text tapped from the title to reach it. The Back check walks them.
   */
  screens: z
    .array(
      z.looseObject({
        id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        tap: z
          .string()
          .min(1)
          .max(200)
          .refine((tap) => tap.split('>').every((text) => text.trim() !== ''), 'Tap path has an empty step'),
        /** The path ends on the title or main menu (past a splash screen): no Back is expected there. */
        root: z.boolean().optional(),
      }),
    )
    .max(8)
    .refine(
      (screens) => new Set(screens.map((screen) => screen.id)).size === screens.length,
      'Screen IDs must be unique',
    )
    .optional(),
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

export type SaveData<S> = { saveSchemaVersion: number; data: S; thumbnail?: string };
/** What a scenario starts from: its name and the run's seed (`?seed=`, else one derived from the name). */
export type ScenarioStart = { name: string; seed: number };
export type PlacementResult = { ok: true } | { ok: false; reason: string };

export interface GameModule<D, S> {
  manifest: GameManifest;
  designSchema: z.ZodType<D>;
  controls: ControlDecl[];
  mount(host: HostApi, design: D, save?: SaveData<S>): Promise<GameInstance<D, S>>;
  /**
   * Named start states. `?scenario=<name>` mounts the game with the state its function returns, straight into that
   * moment (map, position, inventory, time of day, mode), past the title and menus. The same name and seed always
   * return the same state, and a scenario run never writes the player's real save.
   */
  scenarios?: Record<string, (start: ScenarioStart) => SaveData<S>>;
  /** Maps a stored override after a control changed; `'drop'` discards it. */
  migrateOverride?(controlId: string, value: unknown): unknown | 'drop';
}

export interface GameInstance<D, S> {
  pause(): void;
  resume(): void;
  dispose(): void;
  /** Run a declared transient editor action in edit mode. */
  editorAction?(id: string): void;
  /** Open the map maker's saved scene in edit mode. Apply it synchronously, or throw before changing the current scene. */
  loadScene?(head: SceneHead): undefined;
  /** Synchronously apply an authored arena layout or begin/reset a transient combat test. */
  editorArena?(update: ArenaUpdate): void;
  /** Deterministic given `next` (E04-15). */
  applyDesign(next: D, patches: Patch[]): 'live' | 'restart-scene';
  /** Also the `renderGameToText` source (A9 §3.1). */
  serialize(): SaveData<S>;
  /** Called after the SDK sends a freshly serialized save to the host. */
  onSaveWritten?(save: SaveData<S>): void;
  /** `false` mid-fight or mid-draft: the SDK's automatic save reuses the last safe save instead of `serialize()`. */
  canSaveNow?(): boolean;
  restore(save: SaveData<S>): void;
  migrate?(prev: SaveData<unknown>): SaveData<S>;
  pick?(nx: number, ny: number): TargetRef[];
  /** Project a normalized frame point onto the editable surface, or return null when it misses. */
  screenToWorld?(nx: number, ny: number, prefab?: string): Vec3 | null;
  worldToScreen?(id: string): { x: number; y: number } | null;
  validatePlacement?(prefab: string, pose: Pose): PlacementResult;
  setSelection?(ids: string[]): void;
  /** Bridge `editor.camera`; throws for an unknown `target`. */
  setCamera?(mode: 'follow' | 'free', target?: string): void;
  /** Game-state checks `gm qa playtest` reads while the bot plays; see `QaInvariant`. */
  qa?: { invariants(): QaInvariant[] };
  /** Required by every template (E04-15). */
  net: MultiplayerHooks;
}

/** One game-state rule, such as "one piece per cell"; `ok: false` fails the playtest with `detail`. */
export interface QaInvariant {
  name: string;
  ok: boolean;
  detail?: string;
}

/**
 * D-HOOKS test surface: the bridge `test.*` messages, and window globals in draft and test builds
 * only: `window.__gm` (this object), `window.render_game_to_text`, `window.advanceTime`, plus the
 * aliases `window.__gm.tick(seconds)`, `window.__frame(t)`, `window.__ready`, `window.__marks`.
 * T10 names map as `act` → `inject`, `tap` → `hitTest`, `reseed` → `setSeed`, `frame(t)` → `renderAt`.
 */
export interface GmTestHooks {
  ready: boolean;
  marks: [string, number][];
  /** Fixed 1/60 s steps, no render until the last step. */
  advanceTime(ms: number): void;
  /** Keyframe + advanceTime to absolute time, one render. */
  renderAt(ms: number): void;
  renderGameToText(): {
    coords: string;
    tick: number;
    mode: 'play' | 'edit';
    state: unknown;
    players: unknown[];
    rngState?: { seed: number; state: number };
  };
  /** `calls` is the draw calls of the most recently rendered frame, not a since-boot total (#272). */
  renderInfo(): {
    calls: number;
    triangles: number;
    frameMs: number;
    textureBytes: number;
    backend: string;
  };
  hitTest(nx: number, ny: number): boolean;
  /** Restore a state keyframe while replay hooks are enabled by the host. */
  restore(save: SaveData<unknown>, tick?: number): void;
  setSeed(seed: number, state?: { seed: number; state: number }): void;
  inject(frame: ActionFrame): void;
  probes(): Record<string, number | string | boolean>;
  events(since: number): { t: number; type: string; data?: unknown }[];
  seed(): number;
}

export interface MultiplayerHooks {
  /** Host-minted ids, spawn points. */
  spawn(playerIndex: number, playerId: string): void;
  despawn(playerId: string): void;
  /** Host client, 20 Hz. */
  snapshot(): { tick: number; state: unknown };
  /** Peers; the SDK interpolates between two snapshots. */
  applySnapshot(s: { tick: number; state: unknown }): void;
  /** Per-player HUD; private fields never included. */
  hud(playerIndex: number): HudModel;
}

/** A state slice with the tick it was captured at. */
export type Snapshot = { tick: number; state: unknown };

/**
 * The per-seat authority hooks (netcode v2). Optional on `GameInstance.net` so every game written against
 * `MultiplayerHooks` still compiles; presence is what a `'per-seat'` manifest is checked against at `boot`.
 *
 * `restore` must apply exactly the slice it is given: the SDK restores three remote seats and the local one
 * independently, so a merge that replaced the whole state would overwrite the local seat.
 */
export interface MultiplayerHooksV2 extends MultiplayerHooks {
  /** `{ seat }` captures that seat's owned state; `{}` captures the shared state. */
  capture?(scope: { seat?: number }): Snapshot;
  restore?(snapshot: Snapshot): void;
  /** A flat, canonically ordered list of integers: seats ascending, then entity ids sorted by code unit. */
  digest?(): readonly number[];
  /**
   * What `seat` may receive from this client on this publish (netcode §5.2.1). Called on the sending side only, once
   * per recipient per publish, and the returned `Snapshot` is encoded as that recipient's `net.state` — so a field
   * this returns less of is a field that recipient never holds. Absent, the client publishes its own owned slice to
   * everyone (`capture({ seat: localSeat })`), which is the no-visibility path byte for byte.
   *
   * Only a `'per-seat'` manifest may implement it: host authority packs one snapshot for every peer and cannot filter.
   * A redacted field is absent from the returned state, never `null` or `0`, and `restore` merges the keys it is given
   * so an absent field keeps the recipient's own reconstruction.
   */
  view?(seat: number): Snapshot;
}

export type Viewport = {
  w: number;
  h: number;
  dpr: number;
  orientation: 'landscape' | 'portrait';
  safe: Insets;
  /** Space covered by the host's visible on-screen controls, when the host reports it. */
  controlsInset?: Insets;
};
export type PlayerSettings = {
  mute: boolean;
  volume: number;
  musicVolume?: number;
  haptics?: boolean;
  touchSide?: 'left' | 'right';
  textScale: number;
  reduceMotion: boolean;
  /** No full-screen flashes (photosensitivity); the SDK feel module reads it. */
  reduceFlash?: boolean;
  /** Camera shake strength, 0 (none) to 1 (full). */
  shakeStrength?: number;
  /** Status-effect and particle intensity, 0 to 1. */
  effectIntensity?: number;
  gameOptions?: Record<string, boolean | string | number>;
  keyboardBindings?: Record<string, string>;
};

/** One bundled game worker with replaceable pending input and output. */
export interface GameWorker {
  /** Start a self-contained module from a path relative to the game bundle. */
  start(modulePath: string): void;
  /** Snapshot the value and replace any input still waiting to be processed. */
  postMessage(data: unknown): void;
  /** Consume the newest available reply. A reply may itself contain undefined. */
  takeMessage(): { data: unknown } | undefined;
  /** Stop the worker and discard its pending messages. Another worker can then be started. */
  terminate(): void;
}

/** A4 §6 host surface plus test-hook registration. */
export interface HostApi {
  capabilities: ReadonlySet<string>;
  /** Enumerate saved heads and read exactly a listed revision. A changed or unavailable head rejects. */
  scenes?: {
    list(): Promise<readonly SceneRef[]>;
    read(ref: SceneRef): Promise<SceneHead>;
  };
  /** Available on hosts that provide an isolated worker realm. */
  worker?: GameWorker;
  /** Seeded random source for replayable game logic. The host supplies the seed for the session. */
  rng: { next(): number; int(n: number): number; seed(): number };
  input: { on(action: string, cb: (v: ActionValue) => void): () => void };
  viewport: {
    onChange(cb: (v: Viewport) => void): () => void;
    current(): Viewport;
  };
  events: {
    emit(kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown): void;
  };
  haptics: { pulse(pattern: 'light' | 'medium' | 'heavy' | number[]): void };
  settings: { onChange(cb: (s: PlayerSettings) => void): () => void };
  test: { register(hooks: GmTestHooks): void };
  /** Hide the host Pause control on the game's own menu screens; it shows by default and again after a reload. */
  setHostPauseVisible?(visible: boolean): void;
  /** Open the host-owned pause menu. The player resumes through that menu. */
  requestPause?(): void;
  /**
   * Show the host's run-start sheet with these manifest `gameOptions` before a run begins. Resolves true when the
   * player pressed Play (the chosen values reach `settings.onChange` first), false when they backed out or the host
   * has no sheet (`capabilities.has('host.runOptions')` is false).
   */
  runOptions?(options: { title: string; options: readonly string[] }): Promise<boolean>;
  /** Open the host's text grid. Resolves with the accepted text, or null on cancellation. */
  textEntry?: { open(options: TextEntryOptions): Promise<string | null> };
  /**
   * The host Back button. An open `createMenu` menu shows it without being asked, unless it is the `rootScreen`;
   * enable it for any other screen. Back runs these handlers while enabled, else the menu's `onBack`, else the game
   * reloads at its root screen.
   */
  back?: {
    set(options: { enabled: boolean; label?: string }): void;
    on(callback: () => void): () => void;
  };
  /**
   * Choose the host touch controls for the current screen; `gameplay` until set, and again after a reload. `badges`
   * shows a count on each named touch button. At 0 or when `disabled[action]` is true, the button greys and
   * ignores touch presses. Each call replaces both maps.
   */
  controls?: {
    set(options: {
      layout: ControlsLayout;
      badges?: Readonly<Record<string, number>>;
      disabled?: Readonly<Record<string, boolean>>;
    }): void;
    /** The icon the host shows for an action, for in-game prompts: draw it instead of a key or button letter. */
    glyph(action: string): { icon: TouchIcon; svg: string };
  };
  /** Update declared editor panel visibility and current control values for this running session. */
  editor?: {
    setPanels(
      panels: readonly {
        id: string;
        visible: boolean;
        values?: Record<string, unknown>;
      }[],
    ): void;
  };
}

/**
 * The screens that must show Back: every step a mode's tap path passes through before play, and each declared screen.
 */
export function backScreens(manifest: {
  modes?: readonly { id?: string; tap?: string }[];
  screens?: readonly { id: string; tap: string; root?: boolean }[];
}): { id: string; tap: string[] }[] {
  const steps = (tap: string) => tap.split('>').map((text) => text.trim());
  const screens = new Map<string, { id: string; tap: string[] }>();
  for (const screen of manifest.screens ?? [])
    screens.set(steps(screen.tap).join('>'), {
      id: screen.id,
      tap: steps(screen.tap),
    });
  for (const mode of manifest.modes ?? []) {
    const path = mode.tap ? steps(mode.tap) : [];
    for (let length = 1; length < path.length; length += 1) {
      const tap = path.slice(0, length);
      const key = tap.join('>');
      if (!screens.has(key)) screens.set(key, { id: key, tap });
    }
  }
  for (const screen of manifest.screens ?? []) if (screen.root) screens.delete(steps(screen.tap).join('>'));
  return [...screens.values()];
}

export const gameSchemas = {
  'game.v1': gameManifestSchema,
} satisfies Record<'game.v1', z.ZodType>;
