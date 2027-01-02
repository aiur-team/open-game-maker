import type { Patch } from '@ogm/contracts/bridge';
import type { ControlDecl, GameManifest, SaveData } from '@ogm/contracts/game';
import type { Insets } from '@ogm/contracts/input';

export const CHECK_IDS = [
  'C1',
  'C2',
  'C3',
  'C4',
  'C5',
  'C6',
  'C7',
  'C8',
  'C9',
  'C10',
  'C11',
  'C12',
  'C13',
  'C14',
] as const;
export type CheckId = (typeof CHECK_IDS)[number] | 'C0';
export type CheckStatus = 'pass' | 'fail' | 'unchecked';

export type CheckResult = {
  id: CheckId;
  name: string;
  status: CheckStatus;
  detail: string;
  artifacts?: string[];
};

export type GameText = { coords: string; tick: number; mode: 'play' | 'edit'; state: unknown; players: unknown[] };
export type TargetHit = { id: string; nx: number; ny: number };
export type BuildKind = 'test' | 'published';
export type ViewportSize = { width: number; height: number };
export type SuspendObservation = { elapsedMs: number; save?: SaveData<unknown> };

export type OpenOptions = {
  build: BuildKind;
  capabilities: string[];
  viewport: ViewportSize;
  safe: Insets;
  /** Start the game from this save: it is restored before the game's engine starts. */
  save?: SaveData<unknown>;
};

/** One mounted game, driven only through the host frame and the D-HOOKS `test.*` bridge messages. */
export interface Session {
  readonly manifest: GameManifest;
  advanceTime(ms: number): Promise<void>;
  setSeed(seed: number): Promise<void>;
  text(): Promise<GameText>;
  /** Rejects with the game's `error` message when the apply fails. */
  applyDesign(doc: unknown, patches: Patch[]): Promise<'live' | 'restart-scene'>;
  /** Rejects with the game's `error` message when the restore fails. */
  restore(save: SaveData<unknown>): Promise<void>;
  pause(): Promise<void>;
  suspend(): Promise<SuspendObservation>;
  resume(): Promise<void>;
  /** Every `save.write` the game sent, oldest first. */
  saves(): Promise<SaveData<unknown>[]>;
  /** Real time: two animation frames plus `ms`. */
  idle(ms: number): Promise<void>;
  /** Click one tap-path step in the game: its visible text, or `@x,y` fractions of the canvas. */
  tap(step: string): Promise<void>;
  /** Whether the game's latest `host.back` asks for the host Back. */
  backShown(): Promise<boolean>;
  /** `null` when the game sent no `editor.placement`. */
  validatePlacement(
    prefab: string,
    position: [number, number, number],
  ): Promise<{ ok: boolean; reason?: string } | null>;
  /** `editor.pick` over an n×n grid of the frame. */
  scan(n: number): Promise<TargetHit[]>;
  /** Screenshot to `path`; returns the number of distinct colours in a sample of its pixels. */
  still(path: string): Promise<{ colours: number }>;
  /** Names of the D-HOOKS window globals present in the game's window. */
  globals(): Promise<string[]>;
  close(): Promise<void>;
}

export type GameSource = {
  dir: string;
  manifest: GameManifest;
  controls: ControlDecl[];
  /** `designSchema.parse({})`: the design the game boots with. */
  design: Record<string, unknown>;
  /** Entity ids across `design/*.json`. */
  entityIds: string[];
  hasMigrateOverride: boolean;
  /** The folder is a finished build: it is checked as it is, not built. */
  finished?: boolean;
};

/** A previous run's out dir (or any dir with this layout): `manifest.json`, `design/*.json`, `save.json`. */
export type PreviousBuild = {
  controlIds: string[];
  entityIds: string[];
  save?: SaveData<unknown>;
};

export type CheckContext = {
  game: GameSource;
  open(options?: Partial<OpenOptions>): Promise<Session>;
  previous?: PreviousBuild;
  /** `<gameDir>/tests/fixtures/save.previous.json` when present. */
  saveFixture?: SaveData<unknown>;
  /** Every JavaScript file of the published build; left out when a finished folder came without one. */
  publishedBundle?: { path: string; text: string }[];
  outDir: string;
};

export type Check = {
  id: (typeof CHECK_IDS)[number];
  name: string;
  run(ctx: CheckContext): Promise<Omit<CheckResult, 'id' | 'name'>>;
};
