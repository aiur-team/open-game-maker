import type { ActionFrame, SaveData, Viewport } from '@ogm/contracts';

import { isPress } from '../shim-emscripten/prebuilt-keys.js';
import type { ShimHostV1, ShimRuntimeV1 } from '../shim-core/index.js';
import { createAudioContextController as createJsLoopAudio } from '../shim-core/web/audio-context.js';
import { fitFrame } from '../shim-core/web/fit.js';
import { createKeyInput as createJsLoopInput } from '../shim-core/web/keys.js';
import { createJsLoopClock } from './clock.js';
import { jsLoopConfigSchema, type JsLoopConfigV1 } from './config.js';
import { createJsLoopWorkerScope } from './workers.js';

export const JSLOOP_BRIDGE_KEY = 'gm.sdk.shim-jsloop.v1';
export const jsLoopCapabilities = { input: true, audio: true, saves: false } as const;
type Config = ReturnType<typeof jsLoopConfigSchema.parse>;

/** The host's per-frame storage implementation owns limits, captured revisions and durable transport. */
export interface JsLoopStorageScope {
  readonly storage: Storage;
  dispose(): void;
}

export interface JsLoopBootOptions {
  prepareStorage?(keys: readonly string[], save: SaveData<unknown> | undefined): Promise<JsLoopStorageScope>;
  startPaused?: boolean;
  renderedFrame?(): void;
  workerSources?: Readonly<Record<string, string>>;
  loadEntry?(url: string): Promise<unknown>;
}

export type JsLoopRuntime = ShimRuntimeV1<unknown, typeof jsLoopCapabilities> & { readonly loaded: Promise<void> };

/** Aspect-fit both game surfaces to the same host-safe rectangle without changing their backing buffers. */
function fitCanvases(config: Config['viewport'], view: Viewport, page: Window): boolean {
  const { safe } = view;
  const width = (view.w || page.innerWidth) - safe.left - safe.right;
  const height = (view.h || page.innerHeight) - safe.top - safe.bottom;
  if (!(width > 0 && height > 0)) return false;
  const frame = fitFrame({ ...view, w: view.w || page.innerWidth, h: view.h || page.innerHeight }, false, config);
  const canvases = config.canvases.map((id) => page.document.getElementById(id));
  if (!canvases.every((canvas): canvas is HTMLCanvasElement => canvas instanceof HTMLCanvasElement)) return false;
  for (const canvas of canvases) {
    Object.assign(canvas.style, {
      position: 'fixed',
      left: `${frame.left}px`,
      top: `${frame.top}px`,
      width: `${frame.width}px`,
      height: `${frame.height}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      margin: '0',
    });
  }
  return canvases.every((canvas) => canvas.width > 0 && canvas.height > 0);
}

/** Attach one staged game to this frame. Lifecycle hooks are available while storage or the module is pending. */
export function launchJsLoop(config: JsLoopConfigV1, host: ShimHostV1, options: JsLoopBootOptions = {}): JsLoopRuntime {
  const validated = jsLoopConfigSchema.parse(config);
  const page = window;
  const key = Symbol.for(JSLOOP_BRIDGE_KEY);
  if (Reflect.has(page, key)) throw new Error('A JS-loop game is already attached to this frame');
  return new JsLoopSession(validated, host, options, page, key);
}

class JsLoopSession implements JsLoopRuntime {
  readonly loaded: Promise<void>;
  readonly dispatchInput: JsLoopRuntime['dispatchInput'];
  readonly setVolume: JsLoopRuntime['setVolume'];
  private readonly listeners = new AbortController();
  private readonly cleanups: Array<() => void> = [];
  private readonly clock: ReturnType<typeof createJsLoopClock>;
  private readonly workers: ReturnType<typeof createJsLoopWorkerScope>;
  private readonly input: ReturnType<typeof createJsLoopInput>;
  private readonly audio: ReturnType<typeof createJsLoopAudio>;
  private readonly bridge: object;
  private disposed = false;
  private loadedEntry = false;
  private importing = false;
  private drew = false;
  private reported = false;
  private hostPaused: boolean;
  private storage: JsLoopStorageScope | undefined;

  constructor(
    private readonly config: Config,
    private readonly host: ShimHostV1,
    private readonly options: JsLoopBootOptions,
    private readonly page: Window,
    private readonly key: symbol,
  ) {
    const report = (error: unknown) => {
      if (typeof page.reportError === 'function') page.reportError(error);
      else
        queueMicrotask(() => {
          throw error;
        });
    };
    this.clock = createJsLoopClock({
      now: () => performance.now(),
      request: (callback) => page.requestAnimationFrame(callback),
      cancel: (id) => page.cancelAnimationFrame(id),
      report,
    });
    this.workers = createJsLoopWorkerScope(options.workerSources ?? {}, {
      open: (source, settings) => new Worker(source, settings),
      revoke: (url) => URL.revokeObjectURL(url),
      defer: (callback) => queueMicrotask(callback),
      report,
    });
    this.input = createJsLoopInput(config.bindings, this.clock, page);
    this.audio = createJsLoopAudio(page);
    this.dispatchInput = this.input.dispatch;
    this.setVolume = this.audio.setVolume;
    this.hostPaused = options.startPaused ?? false;
    const getStorage = () => {
      if (!this.storage) throw new Error('JS-loop storage was not provisioned for this frame');
      return this.storage.storage;
    };
    const afterDraw = <T>(draw: () => T): T => {
      const result = draw();
      this.drew = true;
      this.reportFrame();
      if (!this.disposed && !this.isPaused()) options.renderedFrame?.();
      return result;
    };
    this.bridge = {
      clock: this.clock,
      input: this.input,
      audio: this.audio,
      worker: this.workers.create,
      get storage(): Storage {
        return getStorage();
      },
      afterDraw,
    };
    Object.defineProperty(page, key, { value: this.bridge, configurable: true });
    try {
      this.subscribe();
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.loaded = this.load().catch((error: unknown) => {
      this.dispose();
      throw error;
    });
    // The lifecycle owner may inspect or attach this promise after the frame was created.
    void this.loaded.catch(() => undefined);
  }

  private resize(): boolean {
    return fitCanvases(this.config.viewport, this.host.viewport.current(), this.page);
  }

  private held(): boolean {
    return this.hostPaused || this.page.document.visibilityState === 'hidden';
  }

  private isPaused(): boolean {
    return !this.loadedEntry || this.held();
  }

  private reportFrame(): void {
    if (!this.reported && !this.disposed && this.drew && !this.isPaused() && this.resize()) {
      this.host.ready();
      this.reported = true;
    }
  }

  private readonly sync = (): void => {
    const paused = this.isPaused();
    this.input.setPaused(paused);
    this.audio.setPaused(paused);
    // Module evaluation may await a game timer after storage has been provisioned.
    this.clock.setPaused(this.held() || (!this.importing && !this.loadedEntry));
    this.workers.setPaused(this.held());
    this.reportFrame();
  };

  private detachBridge(): void {
    if (!this.importing && Reflect.get(this.page, this.key) === this.bridge)
      Reflect.deleteProperty(this.page, this.key);
  }

  readonly dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.abort();
    this.workers.dispose();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.input.dispose();
    this.clock.dispose();
    this.audio.dispose();
    this.storage?.dispose();
    this.detachBridge();
  };

  private async load(): Promise<void> {
    this.host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    const { startupRestore } = this.host;
    const previous = startupRestore?.kind === 'pending' ? await startupRestore.wait() : startupRestore?.save;
    if (this.disposed) return;
    if (this.config.storage) {
      if (!this.options.prepareStorage)
        throw new Error('JS-loop declared storage requires the per-frame storage provider');
      const scope = await this.options.prepareStorage(this.config.storage.keys, previous);
      if (this.disposed) {
        scope.dispose();
        return;
      }
      this.storage = scope;
    } else if (previous) {
      throw new Error('JS-loop has no declared storage for the selected save');
    }
    this.resize();
    const url = new URL(this.config.entry, this.page.document.baseURI).href;
    this.importing = true;
    this.sync();
    try {
      await (this.options.loadEntry ?? ((entry) => import(/* @vite-ignore */ entry)))(url);
    } finally {
      this.importing = false;
      if (this.disposed) this.detachBridge();
    }
    if (this.disposed) return;
    this.loadedEntry = true;
    this.sync();
  }

  private pressed = false;

  /* OGM's buttons and a controller are no gesture inside this frame, so each press and release asks for sound. */
  private readonly passInput = (frame: Pick<ActionFrame, 'actions' | 'playerIndex' | 'cancelPending'>): void => {
    const pressed = Object.values(frame.actions).some(isPress);
    if (pressed || this.pressed) this.audio.hostPress();
    this.pressed = pressed;
    this.dispatchInput(frame as ActionFrame);
  };

  private subscribe(): void {
    this.cleanups.push(this.host.settings.onChange(this.audio.setVolume), this.host.onInput(this.passInput));
    this.cleanups.push(
      this.host.viewport.onChange(() => {
        this.resize();
        this.reportFrame();
      }),
    );
    const { signal } = this.listeners;
    this.page.addEventListener(
      'resize',
      () => {
        this.resize();
        this.reportFrame();
      },
      { signal },
    );
    this.page.document.addEventListener('visibilitychange', this.sync, { signal });
    this.page.addEventListener(
      'pagehide',
      (event) => {
        if (!event.persisted) this.dispose();
      },
      { signal },
    );
  }

  readonly setPaused = (paused: boolean): void => {
    if (this.disposed) return;
    this.hostPaused = paused;
    this.sync();
  };
}
