import type { ActionFrame, GameManifest, PlayerSettings } from '@ogm/contracts';

import { validOwnedDataFiles, type OwnedDataFile } from '../owned-data/validation.js';
import {
  SHIM_PROTOCOL_VERSION,
  type ShimAdapterV1,
  type ShimHostV1,
  type ShimLoadProgressV1,
  type ShimRuntimeV1,
} from '../shim-core/contract.js';
import { beginWasmStartup } from '../shim-core/startup.js';

/** The reviewed engine worker owns its private mount, native pause, input, and audio. */
export interface OpenRCT2V1Port {
  start(options: {
    files: readonly OwnedDataFile[];
    paused: boolean;
    settings: PlayerSettings;
    signal: AbortSignal;
    firstFrame(): void;
    failed(error: unknown): void;
  }): Promise<void>;
  /** Accept changes while start is pending and release held inputs on pause. */
  setPaused(paused: boolean): void;
  dispatchInput(frame: ActionFrame): void;
  /** Accept settings while start is pending; initialize audio with the supplied settings. */
  setVolume(settings: PlayerSettings): void;
  dispose(): void;
}

export interface OpenRCT2V1Config {
  sourceRevision: string;
  files: readonly OwnedDataFile[];
  port: OpenRCT2V1Port;
}

// Native parks may embed player-owned objects; path isolation alone cannot make their bytes safe to export.
const capabilities = { input: true, audio: true, saves: false } as const;
export type OpenRCT2V1Runtime = ShimRuntimeV1<never, typeof capabilities> & { readonly startup: Promise<void> };
type PortEvent =
  { kind: 'pause'; value: boolean } | { kind: 'volume'; value: PlayerSettings } | { kind: 'input'; value: ActionFrame };

function requireRevision(revision: string): void {
  if (!/^[a-f0-9]{40}$/u.test(revision)) throw new Error('OpenRCT2 source revision must be pinned');
}

function prepare(config: OpenRCT2V1Config, host: ShimHostV1<never>): OwnedDataFile[] {
  try {
    requireRevision(config.sourceRevision);
    if (
      !validOwnedDataFiles(config.files, 8 * 1024 ** 3) ||
      !config.files.some((file) => file.path.toLowerCase() === 'data/g1.dat')
    ) {
      throw new Error('Invalid OpenRCT2 owned-data pack');
    }
    if (host.startupRestore)
      throw new Error('OpenRCT2 save restore is disabled because parks can contain packed objects');
    return config.files.map(({ path, blob }) => ({ path, blob }));
  } catch (error) {
    try {
      config.port.dispose();
    } catch {
      /* Preserve the configuration failure. */
    }
    throw error;
  }
}

class OpenRCT2Session implements OpenRCT2V1Runtime {
  readonly startup: Promise<void>;
  private readonly controller = new AbortController();
  private readonly unsubs: (() => void)[] = [];
  private resolveStartup!: () => void;
  private rejectStartup!: (error: unknown) => void;
  private disposed = false;
  private opened = false;
  private reconciling = true;
  private opening = false;
  private rendered = false;
  private started = false;
  private reportingReady = false;
  private readyReported = false;
  private paused = false;
  private volume: PlayerSettings | undefined;
  private readonly events: PortEvent[] = [];
  private draining = false;
  private desiredPause: boolean | undefined;
  private desiredVolume: PlayerSettings | undefined;
  private progress: ReturnType<typeof beginWasmStartup> | undefined;
  private reportedMemoryFailure = false;

  constructor(
    config: OpenRCT2V1Config,
    private readonly host: ShimHostV1<never>,
    private readonly port = config.port,
  ) {
    const files = prepare(config, host);
    this.startup = new Promise<void>((resolve, reject) => {
      this.resolveStartup = resolve;
      this.rejectStartup = reject;
    });
    void this.startup.catch(() => undefined);
    try {
      this.subscribe(() => host.onInput((frame) => this.dispatchInput(frame)));
      this.subscribe(() => host.settings.onChange((settings) => this.setVolume(settings)));
    } catch (error) {
      try {
        this.close(error);
      } catch {
        /* Preserve the subscription failure. */
      }
      throw error;
    }
    void Promise.resolve()
      .then(() => this.open(files))
      .catch((error: unknown) => this.fail(error));
  }

  private subscribe(register: () => () => void) {
    if (this.disposed) return;
    const stop = register();
    if (this.disposed) stop();
    else this.unsubs.push(stop);
  }

  private close(error: unknown) {
    if (this.disposed) return;
    this.disposed = true;
    this.events.length = 0;
    this.progress?.finish();
    this.rejectStartup(error);
    this.controller.abort(error);
    const errors: unknown[] = [];
    for (const stop of this.unsubs.splice(0)) {
      try {
        stop();
      } catch (failure) {
        errors.push(failure);
      }
    }
    try {
      this.port.dispose();
    } catch (failure) {
      errors.push(failure);
    }
    if (errors.length) throw new AggregateError(errors, 'OpenRCT2 frame disposal failed');
  }

  private fail(error: unknown) {
    if (this.disposed) return;
    const kind = this.started ? 'runtime' : 'startup';
    this.progress?.fail(error);
    if (this.disposed) return;
    try {
      this.close(error);
    } catch {
      /* Preserve the engine failure. */
    }
    if (!this.reportedMemoryFailure) {
      try {
        this.host.reportError?.(kind);
      } catch {
        /* Reporting must not replace the engine failure. */
      }
    }
  }

  private finish() {
    if (
      this.disposed ||
      this.started ||
      this.reportingReady ||
      this.draining ||
      this.events.length > 0 ||
      this.reconciling ||
      !this.opened ||
      !this.rendered ||
      this.paused
    )
      return;
    try {
      if (!this.readyReported) {
        this.reportingReady = true;
        this.progress?.finish();
        this.host.ready();
        this.readyReported = true;
        this.reportingReady = false;
      }
      if (this.disposed || this.paused) return;
      this.started = true;
      this.resolveStartup();
    } catch (error) {
      this.fail(error);
    }
  }

  private enqueue(event: PortEvent) {
    if (event.kind === 'pause') {
      if (this.desiredPause === event.value) return;
      this.desiredPause = event.value;
    } else if (event.kind === 'volume') {
      const prior = this.desiredVolume;
      if (
        prior &&
        prior.mute === event.value.mute &&
        prior.volume === event.value.volume &&
        prior.musicVolume === event.value.musicVolume
      )
        return;
      this.desiredVolume = event.value;
    }
    this.events.push(event);
    this.drain();
  }

  private drain() {
    if (this.disposed || this.draining) return;
    this.draining = true;
    try {
      let count = 0;
      while (this.events.length && !this.disposed) {
        if (++count > 1024) throw new Error('OpenRCT2 port did not settle');
        const event = this.events.shift()!;
        if (event.kind === 'pause') this.port.setPaused(event.value);
        else if (event.kind === 'volume') this.port.setVolume(event.value);
        else this.port.dispatchInput(event.value);
      }
    } finally {
      this.draining = false;
    }
    this.finish();
  }

  private async open(files: readonly OwnedDataFile[]) {
    if (this.disposed) return;
    const progress = beginWasmStartup({
      send: (type: string, payload: unknown) => {
        if (this.disposed) return;
        if (type === 'load.progress') {
          try {
            this.host.loadProgress(payload as ShimLoadProgressV1);
          } catch (error) {
            this.fail(error);
          }
        } else if (type === 'error') {
          this.reportedMemoryFailure = true;
          try {
            this.host.reportError?.('startup', 'runtime-out-of-memory');
          } catch {
            /* Ignore reporting errors. */
          }
        }
      },
    });
    if (this.disposed) {
      progress.finish();
      return;
    }
    this.progress = progress;
    this.opening = true;
    const initialSettings = this.volume ?? { mute: true, volume: 0, textScale: 1, reduceMotion: false };
    this.desiredPause = this.paused;
    this.desiredVolume = initialSettings;
    this.draining = true;
    let operation: Promise<void>;
    try {
      operation = this.port.start({
        files,
        paused: this.paused,
        settings: initialSettings,
        signal: this.controller.signal,
        firstFrame: () => {
          this.rendered = true;
          this.finish();
        },
        failed: (error) => this.fail(error),
      });
      void operation.catch(() => undefined);
    } finally {
      this.draining = false;
    }
    this.drain();
    await operation;
    if (this.disposed) return;
    this.opened = true;
    this.desiredPause = undefined;
    this.enqueue({ kind: 'pause', value: this.paused });
    if (this.disposed) return;
    if (this.volume) {
      this.desiredVolume = undefined;
      this.enqueue({ kind: 'volume', value: this.volume });
    }
    this.reconciling = false;
    this.finish();
  }

  private guarded(action: () => void) {
    if (this.disposed) return;
    try {
      action();
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  setPaused(value: boolean) {
    this.guarded(() => {
      this.paused = value;
      if (this.opening) this.enqueue({ kind: 'pause', value });
      if (!this.draining && !this.paused) this.finish();
    });
  }
  dispatchInput(frame: ActionFrame) {
    this.guarded(() => {
      if (this.started && !this.paused) this.enqueue({ kind: 'input', value: structuredClone(frame) });
    });
  }
  setVolume(settings: PlayerSettings) {
    this.guarded(() => {
      this.volume = { ...settings };
      if (this.opening) this.enqueue({ kind: 'volume', value: this.volume });
    });
  }
  dispose() {
    this.close(new DOMException('OpenRCT2 frame disposed', 'AbortError'));
  }
}

export const openRCT2V1Adapter = {
  family: 'openrct2',
  protocolVersion: SHIM_PROTOCOL_VERSION,
  capabilities,
  configureManifest(manifest: GameManifest, config: OpenRCT2V1Config) {
    requireRevision(config.sourceRevision);
    const configured: GameManifest = {
      ...manifest,
      saves: false,
      manualSaveSlots: false,
      wasmRuntime: { ...manifest.wasmRuntime, family: 'emscripten', webgl2: true },
    };
    delete configured.saveSchema;
    delete configured.migratesFrom;
    delete configured.importedSave;
    delete configured.importedSaveMigratesFrom;
    delete configured.asyncSaves;
    return configured;
  },
  boot(config: OpenRCT2V1Config, host: ShimHostV1<never>) {
    return new OpenRCT2Session(config, host);
  },
} satisfies ShimAdapterV1<OpenRCT2V1Config, never, typeof capabilities>;
