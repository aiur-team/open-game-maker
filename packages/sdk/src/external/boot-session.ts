import type { GameManifest, PlayerSettings, SaveData, Viewport } from '@ogm/contracts';
import type { z } from 'zod';

import { boot } from '../core/boot.js';
import { missingPointerControls } from '../core/boot-capabilities.js';
import type { BuildKind, Runtime } from '../core/runtime.js';
import { loadReport } from '../shim-mgba/load-report.js';
import type { EmptyDesign, ExternalGameContext, ExternalGameOptions } from './boot.js';
import { finishExternalSession, installExternalControls, prepareExternalClose } from './boot-input.js';
import { externalModule } from './boot-module.js';
import { createExternalStorage, type ExternalStorage } from './storage.js';

export class ExternalSession {
  readonly adapter: ExternalGameOptions['adapter'];
  readonly abort = new AbortController();
  readonly startedAt = performance.now();
  readonly storage: ExternalStorage | undefined;
  readonly probeEnabled: boolean;
  runtime!: Runtime<EmptyDesign, unknown>;
  paused = false;
  started = false;
  restoring = false;
  initialized = false;
  active = false;
  disposed = false;
  closing = false;
  finishing = false;
  lastSettings: PlayerSettings | undefined;
  lastViewport: Viewport | undefined;
  lastSave: SaveData<unknown> | undefined;
  release = () => {};
  cleanup = () => {};
  flushMenuResume = () => {};
  flushSave: ((acknowledge: () => void) => void) | undefined;
  disposeNow = () => this.runtime.dispose();
  attachCanvas: (canvas?: HTMLCanvasElement) => void = () => {};
  private frameObserved = false;
  private firstFrameSignaled = false;
  private checkpointPending = false;

  constructor(
    readonly options: ExternalGameOptions,
    readonly manifest: GameManifest,
    readonly designSchema: z.ZodType<EmptyDesign>,
    readonly build: BuildKind,
    readonly standalone: boolean,
  ) {
    this.adapter = options.adapter;
    this.probeEnabled = build === 'test' && this.adapter.state !== undefined;
    const config = this.adapter.storage?.config;
    this.storage = config && createExternalStorage(config);
  }

  probeState = () => (this.initialized && this.probeEnabled ? (this.adapter.state?.() ?? null) : null);

  resumeEngine() {
    if (!this.active || this.paused || this.restoring || this.closing || this.disposed) return;
    if (this.started) this.adapter.resume();
    else this.begin();
    this.flushMenuResume();
  }

  async run(): Promise<Runtime<EmptyDesign, unknown>> {
    try {
      this.lastSave = await this.storage?.empty();
      this.runtime = await boot(externalModule(this), {
        hostOrigin: this.options.hostOrigin ?? (this.standalone ? location.origin : undefined),
        build: this.build,
        headless: true,
        relayFaults: true,
        onSaveFlushReady: (flush) => {
          this.flushSave = flush;
        },
        onLifecycleDispose: (dispose) => (this.runtime ? finishExternalSession(this) : dispose()),
        onClosingCapture: () => prepareExternalClose(this),
        isClosing: () => this.closing,
        ...(this.storage ? { testTextState: this.probeState } : {}),
      });
    } catch (error) {
      this.abort.abort();
      try {
        try {
          this.storage?.dispose();
        } finally {
          this.cleanup();
        }
      } catch {
        // Preserve the original boot failure.
      }
      throw error;
    }
    const runtime = this.runtime;
    if (this.disposed) throw new DOMException('External game disposed during startup', 'AbortError');
    if (this.adapter.prepareDispose) {
      this.disposeNow = runtime.dispose.bind(runtime);
      runtime.dispose = () => finishExternalSession(this);
    }
    runtime.hooks.ready = false;
    const pointerError = missingPointerControls(runtime.host.capabilities, this.manifest.inputs);
    if (pointerError) {
      try {
        runtime.send('error', { code: 'runtime_failed', message: pointerError.message });
      } finally {
        runtime.dispose();
      }
      throw pointerError;
    }
    if (
      this.adapter.input.gamepad &&
      !this.standalone &&
      !runtime.host.capabilities.has('host.externalGamepadMappings')
    ) {
      const error = new Error('The host does not support external gamepad mappings');
      const send = runtime.send as (type: string, payload: unknown) => void;
      send('error', { code: 'runtime_failed', message: error.message });
      runtime.dispose();
      throw error;
    }
    runtime.send('load.progress', { phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    this.attachCanvas = installExternalControls(this);
    this.active = true;
    this.begin();
    return runtime;
  }

  reportFailure(error: unknown, code: 'runtime_failed' | 'runtime-out-of-memory' = 'runtime_failed') {
    if (this.disposed) return;
    const send = this.runtime.send as (type: string, payload: unknown) => void;
    send('error', { code, message: String(error).slice(0, 500) });
    try {
      this.disposeNow();
    } catch {
      // Preserve the startup failure; disposal still attempts every cleanup.
    }
  }

  private announceFirstFrame() {
    if (!this.frameObserved || !this.initialized || this.firstFrameSignaled || this.disposed) return;
    this.firstFrameSignaled = true;
    this.runtime.hooks.ready = true;
    window.dispatchEvent(new Event('gm-frame-ready'));
    this.runtime.send('load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: 0 });
    const entries =
      typeof performance.getEntriesByType === 'function'
        ? (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        : [];
    this.runtime.send('load.done', loadReport(performance.now() - this.startedAt, entries));
  }

  private finishStart() {
    if (this.disposed) return;
    try {
      if (this.lastSettings) this.adapter.settings?.(this.lastSettings);
      if (this.lastViewport) this.adapter.viewport?.(this.lastViewport);
      this.initialized = true;
      if (this.checkpointPending) {
        this.checkpointPending = false;
        this.runtime.host.events.emit('checkpoint', {});
      }
      this.flushMenuResume();
      this.announceFirstFrame();
    } catch (error) {
      this.reportFailure(error);
    }
  }

  begin() {
    if (this.started || this.disposed || this.paused || this.restoring) return;
    this.started = true;
    const context: ExternalGameContext = {
      host: this.runtime.host,
      signal: this.abort.signal,
      attachCanvas: (canvas) => this.attachCanvas(canvas),
      isPaused: () => this.paused || this.restoring,
      fail: (error, code) => this.reportFailure(error, code),
      checkpoint: () => {
        if (this.disposed) return;
        if (this.initialized) this.runtime.host.events.emit('checkpoint', {});
        else this.checkpointPending = true;
      },
      saveFailed: () => {
        if (!this.disposed) this.runtime.send('error', { code: 'save_unavailable', message: 'Save failed' });
      },
      ...(this.storage ? { storage: this.storage } : {}),
      firstFrame: () => {
        this.frameObserved = true;
        this.announceFirstFrame();
      },
      renderedFrame: () => {
        if (this.disposed || !this.frameObserved || this.paused || this.restoring) return;
        try {
          this.runtime.render();
        } catch {
          queueMicrotask(() => this.reportFailure(new Error('The game engine stopped unexpectedly.')));
        }
      },
      progress: (value) => {
        if (!this.disposed && !this.firstFrameSignaled) this.runtime.send('load.progress', value);
      },
    };
    try {
      const starting = this.adapter.start(context);
      if (starting)
        void starting.then(
          () => this.finishStart(),
          (error) => this.reportFailure(error),
        );
      else this.finishStart();
    } catch (error) {
      this.reportFailure(error);
    }
  }
}
