import type {
  GameInstance,
  GameManifest,
  GameModule,
  HostApi,
  PlayerSettings,
  SaveData,
  Viewport,
} from '@ogm/contracts';
import type { GameToHost } from '@ogm/contracts/bridge';
import { z } from 'zod';

import { resolveBuildKind, type BuildKind, type Runtime } from '../core/runtime.js';
import { installStandaloneHost } from '../shim-mgba/standalone.js';
import { createExternalInput, type ExternalInput } from './input.js';
import type { ExternalStorage, ExternalStorageConfig } from './storage.js';
import { externalManifest } from './boot-manifest.js';
import { ExternalSession } from './boot-session.js';

export interface ExternalGameContext {
  host: HostApi;
  /** Report the first visible game frame, not merely an initialized canvas or downloaded assets. */
  firstFrame(): void;
  /** Notify the SDK immediately after each external render for screenshots and frame listeners. */
  renderedFrame(): void;
  /** Report genuine download or initialization progress while startup is still in flight. */
  progress(value: Extract<GameToHost, { t: 'load.progress' }>['payload']): void;
  /** Report a terminal engine failure after the adapter has finished starting. */
  fail?(error: Error, code?: 'runtime-out-of-memory'): void;
  /** Persist a completed checkpoint once startup is ready to capture it. */
  checkpoint?(): void;
  /** Report a save failure without stopping the running game. */
  saveFailed?(): void;
  /** Attach the canvas if the game creates it during startup. */
  attachCanvas(canvas: HTMLCanvasElement): void;
  /** Check this after asynchronous startup before advancing the simulation. */
  isPaused(): boolean;
  signal: AbortSignal;
  /** Scoped data is available before the adapter evaluates or starts upstream code. */
  storage?: ExternalStorage;
  /** The accepted save, available before an adapter starts its engine. */
  startupSave?: SaveData<unknown>;
}

/** A game-owned save format that cannot use the imported-file bundle. */
export interface ExternalSavePort {
  readonly saveSchemaVersion: number;
  empty(): SaveData<unknown> | Promise<SaveData<unknown>>;
  capture(): SaveData<unknown> | Promise<SaveData<unknown>>;
  restore(snapshot: SaveData<unknown>): void | Promise<void>;
  canCapture(): boolean;
  /** False means a failed restore left native state unsafe to continue. */
  isSafe?(): boolean;
  /** Whether the supplied pre-restore snapshot can actually be used for rollback. */
  canRollback?(snapshot: SaveData<unknown>): boolean;
  dispose(): void;
  readonly allowRunningRestore?: boolean;
  onSaveWritten?(snapshot: SaveData<unknown>): void;
}

/** A mounted editor. Without `serialize` and `restore`, saving works as it does with no editor. `net` is never read. */
export type ExternalGameInstance<D> = Omit<GameInstance<D, unknown>, 'serialize' | 'restore' | 'net'> &
  Partial<Pick<GameInstance<D, unknown>, 'serialize' | 'restore' | 'net'>>;

/** Game-specific hooks. The game must pause simulation, workers and audio, and hide its duplicate pause menu. */
export type ExternalGameEditor<D> = Pick<GameModule<D, unknown>, 'manifest' | 'designSchema' | 'controls'> & {
  mount(
    ...args: Parameters<GameModule<D, unknown>['mount']>
  ): ExternalGameInstance<D> | Promise<ExternalGameInstance<D>>;
};

export interface ExternalGameAdapter<D = EmptyDesign> {
  start(context: ExternalGameContext): void | Promise<void>;
  /** Safe as soon as start is called, including while its promise is pending. */
  pause(): void;
  resume(): void;
  /** Run the game's final callback while its storage and bridge are still available. */
  prepareDispose?(): void;
  dispose(): void;
  input: ExternalInput;
  storage?: {
    config: ExternalStorageConfig;
    /** Finish the engine's native checkpoint before the SDK captures its declared files. */
    beforeCapture?(): void | Promise<void>;
    canCapture?(): boolean;
  };
  /** Preserve an existing game-owned save format through the same host lifecycle. */
  save?: ExternalSavePort;
  canCaptureSave?(): boolean;
  /** Optional existing game module for authored controls and editor actions. */
  editor?: ExternalGameEditor<D>;
  settings?(settings: PlayerSettings): void;
  viewport?(viewport: Viewport): void;
  /** The engine plays a match over the room's messages itself. Only then may the manifest declare `net`. */
  carriesMatch?: boolean;
  /** JSON-safe simulation state with a monotonic simulation tick, sampled only in test builds. */
  state?(): { tick: number; [key: string]: unknown };
  /** Save-compatible synchronous test state for an engine with a legacy save format. */
  testSaveState?(): unknown;
}

export interface ExternalGameOptions<D = EmptyDesign> {
  manifest: GameManifest;
  adapter: ExternalGameAdapter<D>;
  build: BuildKind;
  hostOrigin?: string;
  /** Existing canvas for the SDK keyboard mapping; omit when the game receives only host action frames. */
  canvas?: HTMLCanvasElement;
}

const emptyDesign = z
  .object({
    schemaVersion: z.literal(1).default(1),
    globals: z.looseObject({}).prefault({}),
    entities: z.record(z.string(), z.never()).default({}),
  })
  .prefault({});
export type EmptyDesign = z.infer<typeof emptyDesign>;

/** Boot an existing game through the SDK while keeping its source and build in its own repository. */
export async function bootExternalGame<D = EmptyDesign>(options: ExternalGameOptions<D>): Promise<Runtime<D, unknown>> {
  const build = resolveBuildKind(options.build);
  const manifest = externalManifest(options, build);
  // Validate the mapping before starting or creating the bridge.
  createExternalInput(manifest, options.adapter.input, undefined, () => 0);
  const standalone = !options.hostOrigin && window.parent === window;
  if (standalone) installStandaloneHost(build);
  // Without an editor the empty-design module ignores design updates; an editor always supplies its own schema.
  const design = options.adapter.editor?.designSchema ?? (emptyDesign as unknown as z.ZodType<D>);
  return new ExternalSession(options, manifest, design, build, standalone).run();
}
