import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import type { OwnedDataFile } from '../owned-data/validation.js';
import type { OpenRCT2V1Port } from './adapter.js';
import { mountOpenRCT2OwnedData } from './owned-data.js';
import { installOpenRCT2WorkerGlobals } from './worker-globals.js';

type NativeFs = Parameters<typeof mountOpenRCT2OwnedData>[0] & { filesystems: { WORKERFS: unknown } };
export interface OpenRCT2NativeEngine {
  FS: NativeFs;
  callMain(args: string[]): number | undefined;
  pauseMainLoop(): void;
  resumeMainLoop(): void;
}

export interface OpenRCT2NativePortOptions {
  canvas: OffscreenCanvas;
  wasmBinary: Uint8Array;
  runtimeFiles: readonly OwnedDataFile[];
  /** Supply a reviewed factory and bytes; this port does not fetch or attest executables. */
  createEngine(options: {
    canvas: OffscreenCanvas;
    wasmBinary: Uint8Array;
    noInitialRun: true;
  }): Promise<OpenRCT2NativeEngine>;
  /** Must signal an actual visible first frame, not just an initialized canvas. */
  observeFirstFrame(canvas: OffscreenCanvas, firstFrame: () => void): () => void;
  input: { dispatch(frame: ActionFrame): void; release(): void; dispose(): void };
  audio?: {
    context?(): AudioContext;
    setVolume(settings: PlayerSettings): void;
    setPaused(paused: boolean): void;
    dispose(): void;
  };
}

class OpenRCT2NativePort implements OpenRCT2V1Port {
  private used = false;
  private disposed = false;
  private paused = false;
  private running = false;
  private engine: OpenRCT2NativeEngine | undefined;
  private unmountData: (() => void) | undefined;
  private unmountRuntime: (() => void) | undefined;
  private stopFrame: (() => void) | undefined;
  private signal: AbortSignal | undefined;

  constructor(private readonly options: OpenRCT2NativePortOptions) {}

  private readonly abort = () => {
    try {
      this.dispose();
    } catch {
      /* The worker will be terminated by its owner. */
    }
  };

  private checkActive() {
    if (this.disposed || this.signal?.aborted)
      throw this.signal?.reason ?? new DOMException('OpenRCT2 worker disposed', 'AbortError');
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.signal?.removeEventListener('abort', this.abort);
    const failures: unknown[] = [];
    for (const cleanup of [
      () => {
        if (this.running) this.engine?.pauseMainLoop();
      },
      () => this.options.input.release(),
      () => this.options.input.dispose(),
      () => this.stopFrame?.(),
      () => this.unmountRuntime?.(),
      () => this.unmountData?.(),
      () => this.options.audio?.dispose(),
    ]) {
      try {
        cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'OpenRCT2 worker cleanup failed');
  }

  async start(start: Parameters<OpenRCT2V1Port['start']>[0]) {
    if (this.used || this.disposed) throw new Error('OpenRCT2 native port cannot be restarted');
    this.used = true;
    this.signal = start.signal;
    this.paused = start.paused;
    this.signal.addEventListener('abort', this.abort, { once: true });
    try {
      this.checkActive();
      this.options.audio?.setVolume(start.settings);
      this.checkActive();
      this.options.audio?.setPaused(this.paused);
      this.checkActive();
      const observer = this.options.observeFirstFrame(this.options.canvas, () => {
        queueMicrotask(() => {
          if (this.disposed) return;
          try {
            start.firstFrame();
          } catch (error) {
            start.failed(error);
          }
        });
      });
      if (this.disposed || start.signal.aborted) {
        observer();
        this.checkActive();
      }
      this.stopFrame = observer;
      const environment = installOpenRCT2WorkerGlobals(this.options.canvas, {
        ...(this.options.audio?.context ? { audioContext: () => this.options.audio!.context!() } : {}),
      });
      this.engine = await this.options.createEngine({
        canvas: this.options.canvas,
        wasmBinary: this.options.wasmBinary,
        noInitialRun: true,
      });
      this.checkActive();
      this.engine.FS.mkdir('/persistent');
      const workerFs = this.engine.FS.filesystems.WORKERFS;
      this.unmountData = environment.mountOwnedData(this.engine.FS, workerFs, start.files).dispose;
      this.unmountRuntime = environment.mountRuntimeData(this.engine.FS, workerFs, this.options.runtimeFiles);
      const result = this.engine.callMain([]);
      if (result !== undefined && result !== 0) throw new Error('OpenRCT2 native startup failed');
      this.running = true;
      if (this.disposed || start.signal.aborted) {
        this.engine.pauseMainLoop();
        this.checkActive();
      }
      if (this.paused) this.engine.pauseMainLoop();
    } catch (error) {
      try {
        this.dispose();
      } catch {
        /* Preserve the startup failure. */
      }
      throw error;
    }
  }

  setPaused(value: boolean) {
    if (this.disposed) return;
    this.paused = value;
    if (this.paused) {
      this.options.input.release();
      if (this.disposed) return;
    }
    this.options.audio?.setPaused(this.paused);
    if (this.disposed) return;
    if (this.running) {
      if (this.paused) this.engine?.pauseMainLoop();
      else this.engine?.resumeMainLoop();
    }
  }

  dispatchInput(frame: ActionFrame) {
    if (!this.disposed && this.running && !this.paused) this.options.input.dispatch(frame);
  }

  setVolume(settings: PlayerSettings) {
    if (!this.disposed) this.options.audio?.setVolume(settings);
  }
}

/** Start a pinned Emscripten module in a disposable worker with separate read-only data mounts. */
export function createOpenRCT2NativePort(options: OpenRCT2NativePortOptions): OpenRCT2V1Port {
  return new OpenRCT2NativePort(options);
}
