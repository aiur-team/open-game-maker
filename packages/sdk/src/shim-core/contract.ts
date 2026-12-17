import type { ActionFrame, GameManifest, GameToHost, HostApi, PlayerSettings, SaveData } from '@ogm/contracts';

export const SHIM_PROTOCOL_VERSION = 1;

export type ShimCapabilitiesV1 = Readonly<{ input: boolean; audio: boolean; saves: boolean }>;
type FullCapabilities = Readonly<{ input: true; audio: true; saves: true }>;

type ShimHook<Enabled extends boolean, Hook> = Enabled extends true ? Hook : { [Key in keyof Hook]?: never };

export type ShimRuntimeV1<Save = unknown, Capabilities extends ShimCapabilitiesV1 = FullCapabilities> = {
  setPaused(paused: boolean): void;
  dispose(): void;
} & ShimHook<Capabilities['input'], { dispatchInput(frame: ActionFrame): void }> &
  ShimHook<Capabilities['audio'], { setVolume(settings: PlayerSettings): void }> &
  ShimHook<Capabilities['saves'], { captureSave(): SaveData<Save> | Promise<SaveData<Save>> }>;

export type ShimStartupRestoreV1<Save> =
  | { readonly kind: 'available'; readonly save: SaveData<Save> }
  | {
      readonly kind: 'pending';
      wait(): Promise<SaveData<Save> | undefined>;
      /** Release first-frame gating after a family-specific bounded wait. */
      releaseHold?(): void;
      /** Continue observing the original restore after the bounded wait. */
      late?(): Promise<SaveData<Save> | undefined>;
    };

type LoadProgress = Extract<GameToHost, { t: 'load.progress' }>['payload'];
export type ShimLoadProgressV1 = LoadProgress & { phase: Exclude<LoadProgress['phase'], 'ready'> };
export type ShimLoadReportV1 = Extract<GameToHost, { t: 'load.done' }>['payload'];

export interface ShimHostV1<Save = unknown> {
  readonly capabilities: HostApi['capabilities'];
  readonly viewport: HostApi['viewport'];
  readonly settings: HostApi['settings'];
  readonly startupRestore?: ShimStartupRestoreV1<Save>;
  onInput(callback: (frame: ActionFrame) => void): () => void;
  loadProgress(progress: ShimLoadProgressV1): void;
  /** Report a terminal engine failure without passing engine diagnostics or draft credentials to the host. */
  reportError?(kind: 'startup' | 'runtime', code?: 'runtime-out-of-memory'): void;
  /** Call after an actual first frame. The SDK transport may already be ready for startup restore. */
  ready(): void;
}

export interface ShimAdapterV1<Config, Save = unknown, Capabilities extends ShimCapabilitiesV1 = FullCapabilities> {
  readonly family: string;
  readonly protocolVersion: typeof SHIM_PROTOCOL_VERSION;
  readonly capabilities: Capabilities;
  configureManifest(manifest: GameManifest, config: Config): GameManifest;
  boot(
    config: Config,
    host: ShimHostV1<Save>,
  ): ShimRuntimeV1<Save, Capabilities> | Promise<ShimRuntimeV1<Save, Capabilities>>;
}
