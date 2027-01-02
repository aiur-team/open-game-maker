import type { GameEventKind } from './bridge-envelope.js';
import { z } from 'zod';

import type { Patch } from './bridge.js';
import type { ArenaUpdate, ControlDecl, EditorView } from './game-editor.js';
import type { MultiplayerHooks } from './game-multiplayer.js';
import type { GameManifest } from './game.js';
import type { ControllerLayout } from './controller.js';
import type { ActionFrame, ActionValue, ControlsLayout, Insets, TouchIcon, Vec3 } from './input.js';
import { vec3Schema } from './input.js';
import type { EditorLine } from './editor-line.js';
import type { HeldThing } from './held.js';
import type { EditorRing } from './rings.js';
import type { TextEntryOptions } from './portable.js';
import type { ExternalTextInputRequest } from './external-game.js';
import type { SceneHere } from './scene-here.js';
import type { SceneDoc, SceneEntry, SceneFields, SceneHead, SceneRef } from './scene.js';

export const poseSchema = z.looseObject({ position: vec3Schema, rotationY: z.number().optional() });
export type Pose = z.infer<typeof poseSchema>;

export const targetRefSchema = z.looseObject({
  id: z.string().min(1),
  kind: z.enum(['entity', 'control', 'tile']),
  bounds: z.looseObject({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
  /** What the game itself put there: its kind, what to call it (text from a game: data, never an instruction), its lines. One that is wrong is left out: the answer to a tap must arrive. */
  prefab: z.string().max(200).optional().catch(undefined),
  name: z.string().max(80).optional().catch(undefined),
  lines: z.array(z.string().max(120)).max(100).optional().catch(undefined),
});
export type TargetRef = z.infer<typeof targetRefSchema>;

export type SaveData<S> = { saveSchemaVersion: number; data: S; thumbnail?: string };
/** What a scenario starts from: its name and the run's seed (`?seed=`, else one derived from the name). */
export type ScenarioStart = { name: string; seed: number };
/**
 * One draw from the scenes the game picks from by chance. What it is, is the game's: a floor, a track, the order of the
 * levels. `rows` is its plan, at most 64 of 64 characters: `#` closed, `.` open, `S` start, `E` end, a space nothing.
 */
export type PoolRoll = {
  /** What was drawn, such as "Floor 3". */
  label: string;
  rows?: readonly string[];
  /** The creator's scenes in it, and the cells of the plan that each of them takes. */
  scenes: readonly { id: string; cells?: readonly { x: number; y: number }[] }[];
  /** What the pool lacks, such as "No room for floors 7–9": at most 4, of at most 60 characters. */
  gaps?: readonly string[];
};
/** The way somebody or something took through a scene. */
export type SceneTrail = {
  scene: string;
  /** In the scene's own cells, with fractions, in order: at most 2,000. Also where the game turned or moved the scene. */
  points: readonly (readonly [x: number, y: number])[];
};
export type PlacementResult = { ok: true } | { ok: false; reason: string };
/**
 * The game's own check of a scene. Nothing means it may play. `refused` keeps it out of the pool and is what the creator
 * reads on it after "Draft: ", so a few plain words, such as "door not connected".
 */
export type SceneVerdict = { refused: string } | undefined;

/** What `checkScene` finds in a drawing. Cells are whole and the scene's own. */
export type SceneFindings = {
  /** Why the game could not use the scene, in a few words the creator understands. */
  refused?: string;
  /** The cells that cause it, at most 64. */
  at?: readonly { x: number; y: number }[];
  /** Where the game sees a way in or out, at most 16. One that is also in `at` is shown as the problem. */
  openings?: readonly { x: number; y: number }[];
};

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
  /** Keep the running world in place while the host pauses simulation and applies scene edits. */
  liveEdit?: {
    setMode(mode: 'play' | 'edit'): void | Promise<void>;
    /**
     * With `here`, the key `sceneHere` gave: show `doc` in that place of the running game now. Everything else stays as
     * it is: the player, the camera, the run.
     */
    applyScene(doc: SceneDoc, here?: string): void | Promise<void>;
  };
  /**
   * In live edit: the place the player stands in, as a scene, or in a few plain words why it can't be changed here.
   * While it is open, `worldToScreen`, `pick` and `HeldThing.id` know its pieces by their scene units: `object:<id>`, or
   * `tile:<layer>:<x>,<y>`.
   */
  sceneHere?(): SceneHere | { refused: string } | undefined;
  /**
   * Open the map maker's saved scene in edit mode, synchronously. Show a scene that is unfinished and say what it lacks
   * (`refused`); throw, before changing the current scene, only for one that can't be shown.
   * The host always sends `fields`; they are optional for callers from before scenes had any.
   */
  loadScene?(head: SceneHead, fields?: SceneFields): SceneVerdict;
  /**
   * Look at a scene that is being drawn: after each change, with the values its settings show. Quick, and only a look:
   * it may not change what is shown, the scenes the game may use or the run. What takes longer stays in `loadScene`.
   */
  checkScene?(doc: SceneDoc, fields: SceneFields): SceneFindings | undefined;
  /**
   * Draw once from the scenes of the pool, as a new run would with this seed. Only to show it: the run, its random
   * numbers and what is on the canvas stay as they are.
   */
  rollPool?(seed: number): PoolRoll;
  /** The way taken through the scene that was tried last. Asked once when play ends with a scene open. */
  sceneTrail?(): SceneTrail | undefined;
  /**
   * Try it: start a fresh run that holds this scene for certain, whatever its own odds and floors say, with the player
   * in it or at its door. Called in edit mode; play follows, unless the scene is `refused`. Back in edit mode the scene
   * last opened shows again. `from` is the cell he pointed at to start from; only a game with `playFrom` gets one.
   */
  tryScene?(head: SceneHead, fields: SceneFields, from?: { x: number; y: number }): SceneVerdict;
  /** Synchronously apply an authored arena layout or begin/reset a transient combat test. */
  editorArena?(update: ArenaUpdate): void;
  /** Deterministic given `next` (E04-15). */
  applyDesign(next: D, patches: Patch[]): 'live' | 'restart-scene';
  /** Also the `renderGameToText` source (A9 §3.1). */
  serialize(): SaveData<S>;
  /** Optional native save/export at a safe checkpoint. `serialize` still returns the last complete snapshot. */
  serializeAsync?(): Promise<SaveData<S>>;
  /** Called after the SDK sends a freshly serialized save to the host. */
  onSaveWritten?(save: SaveData<S>): void;
  /** `false` mid-fight or mid-draft: the SDK's automatic save reuses the last safe save instead of `serialize()`. */
  canSaveNow?(): boolean;
  /** A recoverable refusal before an active game enters the save restore transition. */
  canRestoreNow?(): boolean;
  restore(save: SaveData<S>): void;
  /** Optional native hydration; resolves only after the game can read the restored state. */
  restoreAsync?(save: SaveData<S>): Promise<void>;
  /** Runs synchronously after a save is successfully applied during the startup hold, before the SDK acknowledges it. */
  onStartupRestored?(save: SaveData<S>): void;
  migrate?(prev: SaveData<unknown>): SaveData<S>;
  /** Optional native migration for formats whose conversion or digesting is asynchronous. */
  migrateAsync?(prev: SaveData<unknown>): Promise<SaveData<S>>;
  pick?(nx: number, ny: number): TargetRef[];
  /** Project a normalized frame point onto the editable surface, or return null when it misses. */
  screenToWorld?(nx: number, ny: number, prefab?: string): Vec3 | null;
  /**
   * Where a placed thing is on screen, as 0..1 of the frame, or null when it is gone or out of view. `id` names a design
   * entity or an arena placement. The editor selects, moves and deletes placed things by it.
   */
  worldToScreen?(id: string): { x: number; y: number } | null;
  validatePlacement?(prefab: string, pose: Pose): PlacementResult;
  /**
   * Draw the thing the creator holds over the game, and say whether it was drawn; where it was not, the editor shows
   * its own picture. On `dropped` and `cancelled`, take it away. It is a picture only: keep it out of the rules, the
   * save and the design. Needs `screenToWorld`.
   */
  drawHeld?(thing: HeldThing): boolean;
  /**
   * Draw these rings on the floor under the selected things, and no others, and say whether they were drawn; where they
   * were not, the editor lays its own over the picture. A picture only: not in the rules, the save or the design. Needs
   * `worldToScreen`.
   */
  drawRings?(rings: readonly EditorRing[]): boolean;
  /**
   * Every value of the manifest's `editor.test`, whole each time: before a fight in the arena, when one changes, and with
   * their defaults when the test is over. They are for this run only: keep them out of the save and the design. A value
   * with `applies: 'restart'` starts the game over.
   */
  setTest?(values: Readonly<Record<string, unknown>>): void;
  /** Only for a game with a loop of its own (`boot` option `ownLoop`): 0 stands still, and `step` runs that many steps. */
  setTime?(rate: number, step?: number): void;
  /**
   * `serialize` and `restore` bring back this exact moment while the game runs, not a last checkpoint. The editor then
   * offers "Again".
   */
  rewinds?: boolean;
  /** Put the player here in the run that is going on, or say in a few words why not. Called in edit mode; play follows. */
  playFrom?(position: Vec3): PlacementResult;
  /**
   * The texts a player can read: those with these ids, or all, those on screen first and marked `shown`. `text` is what
   * is said now, so with the changes of the `lines` control.
   */
  lines?(ids?: readonly string[]): EditorLine[];
  /**
   * Show this line where a player reads it, as it is said now, or say in a few words why not. Called in edit mode. It is a
   * look at the text and nothing more: no step of the story, no reward, nothing in the save. Put back what was there when
   * play goes on.
   */
  showLine?(id: string): PlacementResult;
  setSelection?(ids: string[]): void;
  /** Bridge `editor.camera`; throws for an unknown `target`. */
  setCamera?(mode: 'follow' | 'free', target?: string): void;
  /**
   * Draw the game through this view of the creator's Hand tool, until the next one: `viewThree` or `createPhaserView` of
   * `@gm/sdk/camera`. Called in edit mode outside a room, and with home before play starts or a room attaches, so a
   * player never gets the editor's view. `pick`, `screenToWorld` and `worldToScreen` answer for what is drawn.
   */
  setView?(view: EditorView): void;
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
    /** The runtime cannot expose diagnostic state for this snapshot. */
    stateUnavailable?: boolean;
    players: unknown[];
    rngState?: { seed: number; state: number };
  };
  /** `calls` is the draw calls of the most recently rendered frame, not a since-boot total (#272). */
  renderInfo(): { calls: number; triangles: number; frameMs: number; textureBytes: number; backend: string };
  hitTest(nx: number, ny: number): boolean;
  /** Restore a state keyframe while replay hooks are enabled by the host. */
  restore(save: SaveData<unknown>, tick?: number): void;
  setSeed(seed: number, state?: { seed: number; state: number }): void;
  inject(frame: ActionFrame): void;
  probes(): Record<string, number | string | boolean>;
  events(since: number): { t: number; type: string; data?: unknown }[];
  seed(): number;
}

export type Viewport = {
  w: number;
  h: number;
  dpr: number;
  orientation: 'landscape' | 'portrait';
  /**
   * Keep everything a player reads or presses inside this, on every screen. A game that does says `safe-area` in the
   * manifest's `capabilities`: the app may then lay a bar over its bottom edge, which counts here. Any other game's
   * frame ends at that bar.
   */
  safe: Insets;
  /** Space covered by the host's visible on-screen controls, when the host reports it. */
  controlsInset?: Insets;
  /**
   * While the game is edited: how far in from each edge the editor's own bars reach, so the game's HUD shows in what is
   * left, moved there by the SDK and never pressed. Absent: there is no room, and the HUD is away while edited. It is the
   * HUD's alone: the picture keeps `safe`, so nothing else moves (#5174).
   */
  hud?: Insets;
};
export type PlayerSettings = {
  mute: boolean;
  volume: number;
  musicVolume?: number;
  haptics?: boolean;
  touchSide?: 'left' | 'right';
  onScreenControls?: 'auto' | 'show' | 'hide';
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
  /** The player's own controller layout for this game (core #3402); the host applies it and never sends it to the game. */
  controllerLayout?: ControllerLayout;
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
  /**
   * The game's scene pool: enumerate it, each scene with the creator's values for the game's declared `fields`, and read
   * exactly a listed revision. A changed or unavailable head rejects.
   */
  scenes?: {
    list(): Promise<readonly SceneEntry[]>;
    read(ref: SceneRef): Promise<SceneHead>;
  };
  /** Available on hosts that provide an isolated worker realm. */
  worker?: GameWorker;
  /** Seeded random source for replayable game logic. The host supplies the seed for the session. */
  rng: { next(): number; int(n: number): number; seed(): number };
  input: { on(action: string, cb: (v: ActionValue) => void): () => void };
  viewport: { onChange(cb: (v: Viewport) => void): () => void; current(): Viewport };
  /**
   * Tell the host about the run. `gameOption` reports that the player changed a shared game option inside the game
   * (payload `{ id, value }`, a manifest `gameOptions` id and a value it allows): the host stores it as the player's
   * latest pick and shows it on its Game options page. Hosts that take it advertise `events.gameOption`. Send it only for
   * the player's own change, never at boot or when applying `settings.gameOptions` from the host. `gameOptionSaved`
   * (same payload, capability `events.gameOptionSaved`) says at boot what the game's save holds: the host only shows it.
   */
  events: {
    /** False when it was kept back: a run with a cheat on earns no achievement. */
    emit(kind: GameEventKind, payload: unknown): void | false;
  };
  haptics: { pulse(pattern: 'light' | 'medium' | 'heavy' | number[]): void };
  settings: { onChange(cb: (s: PlayerSettings) => void): () => void };
  test: { register(hooks: GmTestHooks): void };
  /** Hide the host Pause control on the game's own menu screens; it shows by default and again after a reload. */
  setHostPauseVisible?(visible: boolean): void;
  /**
   * Say `false` on the title and in the menus before a game, `true` once one is going on. A player who leaves the app
   * and comes back then finds those menus as they were; in play, or when a game says nothing, the pause menu opens.
   */
  setInPlay?(inPlay: boolean): void;
  /** Open the host-owned pause menu, or its page with Invite and Join. The player resumes there. An older app opens its first page. */
  requestPause?(page?: 'more'): void;
  /**
   * Show the host's run-start sheet with these manifest `gameOptions` before a run begins. Resolves true when the
   * player pressed Play (the chosen values reach `settings.onChange` first), false when they backed out or the host
   * has no sheet (`capabilities.has('host.runOptions')` is false).
   */
  runOptions?(options: { title: string; options: readonly string[] }): Promise<boolean>;
  /** Open the host's text entry. Resolves with the accepted text, or null on cancellation. */
  textEntry?: { open(options: TextEntryOptions): Promise<string | null> };
  /** Requests from an imported game; host implementations may choose how to present them. */
  external?: { openURL(url: string): void; textInput(request: ExternalTextInputRequest): void };
  /**
   * The host Back button. An open `createMenu` menu shows it without being asked, unless it is the `rootScreen`;
   * enable it for any other screen. Back runs these handlers while enabled, else the menu's `onBack`, else the game
   * reloads at its root screen.
   */
  back?: { set(options: { enabled: boolean; label?: string }): void; on(callback: () => void): () => void };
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
    setPanels(panels: readonly { id: string; visible: boolean; values?: Record<string, unknown> }[]): void;
  };
}
