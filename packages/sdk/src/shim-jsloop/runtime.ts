import type { SaveData, Viewport } from '@ogm/contracts';

import type { ShimHostV1, ShimRuntimeV1 } from '../shim-core/index.js';
import { createJsLoopAudio } from './audio.js';
import { createJsLoopClock } from './clock.js';
import { jsLoopConfigSchema, type JsLoopConfigV1 } from './config.js';
import { createJsLoopInput } from './input.js';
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
  const scale = Math.min(width / config.width, height / config.height);
  const canvases = config.canvases.map((id) => page.document.getElementById(id));
  if (!canvases.every((canvas): canvas is HTMLCanvasElement => canvas instanceof HTMLCanvasElement)) return false;
  for (const canvas of canvases) {
    Object.assign(canvas.style, {
      position: 'fixed',
      left: `${safe.left + (width - config.width * scale) / 2}px`,
      top: `${safe.top + (height - config.height * scale) / 2}px`,
      width: `${config.width * scale}px`,
      height: `${config.height * scale}px`,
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

  const listeners = new AbortController();
  const report = (error: unknown) => {
    if (typeof page.reportError === 'function') page.reportError(error);
    else
      queueMicrotask(() => {
        throw error;
      });
  };
  const clock = createJsLoopClock({
    now: () => performance.now(),
    request: (callback) => page.requestAnimationFrame(callback),
    cancel: (id) => page.cancelAnimationFrame(id),
    report,
  });
  const workers = createJsLoopWorkerScope(options.workerSources ?? {}, {
    open: (source, settings) => new Worker(source, settings),
    revoke: (url) => URL.revokeObjectURL(url),
    defer: (callback) => queueMicrotask(callback),
    report,
  });
  const input = createJsLoopInput(validated.bindings, clock, page);
  const audio = createJsLoopAudio(page);
  const { signal } = listeners;
  let disposed = false;
  let loadedEntry = false;
  let importing = false;
  let drew = false;
  let reported = false;
  let hostPaused = options.startPaused ?? false;
  let storage: JsLoopStorageScope | undefined;
  const cleanups: Array<() => void> = [];

  function resize(): boolean {
    return fitCanvases(validated.viewport, host.viewport.current(), page);
  }

  function held(): boolean {
    return hostPaused || page.document.visibilityState === 'hidden';
  }

  function isPaused(): boolean {
    return !loadedEntry || held();
  }

  function reportFrame(): void {
    if (!reported && !disposed && drew && !isPaused() && resize()) {
      host.ready();
      reported = true;
    }
  }

  function sync(): void {
    const paused = isPaused();
    input.setPaused(paused);
    audio.setPaused(paused);
    // Module evaluation may await a game timer after storage has been provisioned.
    clock.setPaused(held() || (!importing && !loadedEntry));
    workers.setPaused(held());
    reportFrame();
  }

  const bridge = {
    clock,
    input,
    audio,
    worker: workers.create,
    get storage(): Storage {
      if (!storage) throw new Error('JS-loop storage was not provisioned for this frame');
      return storage.storage;
    },
    afterDraw<T>(draw: () => T): T {
      const result = draw();
      drew = true;
      reportFrame();
      if (!disposed && !isPaused()) options.renderedFrame?.();
      return result;
    },
  };
  Object.defineProperty(page, key, { value: bridge, configurable: true });

  function detachBridge(): void {
    if (!importing && Reflect.get(page, key) === bridge) Reflect.deleteProperty(page, key);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    listeners.abort();
    workers.dispose();
    for (const cleanup of cleanups.splice(0)) cleanup();
    input.dispose();
    clock.dispose();
    audio.dispose();
    storage?.dispose();
    detachBridge();
  }

  async function load(): Promise<void> {
    host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    const { startupRestore } = host;
    const previous = startupRestore?.kind === 'pending' ? await startupRestore.wait() : startupRestore?.save;
    if (disposed) return;
    if (validated.storage) {
      if (!options.prepareStorage) throw new Error('JS-loop declared storage requires the per-frame storage provider');
      const scope = await options.prepareStorage(validated.storage.keys, previous);
      if (disposed) {
        scope.dispose();
        return;
      }
      storage = scope;
    } else if (previous) {
      throw new Error('JS-loop has no declared storage for the selected save');
    }
    resize();
    const url = new URL(validated.entry, page.document.baseURI).href;
    importing = true;
    sync();
    try {
      await (options.loadEntry ?? ((entry) => import(/* @vite-ignore */ entry)))(url);
    } finally {
      importing = false;
      if (disposed) detachBridge();
    }
    if (disposed) return;
    loadedEntry = true;
    sync();
  }

  try {
    cleanups.push(host.settings.onChange(audio.setVolume), host.onInput(input.dispatch));
    cleanups.push(
      host.viewport.onChange(() => {
        resize();
        reportFrame();
      }),
    );
    page.addEventListener(
      'resize',
      () => {
        resize();
        reportFrame();
      },
      { signal },
    );
    page.document.addEventListener('visibilitychange', sync, { signal });
    page.addEventListener(
      'pagehide',
      (event) => {
        if (!event.persisted) dispose();
      },
      { signal },
    );
  } catch (error) {
    dispose();
    throw error;
  }
  const loaded = load().catch((error: unknown) => {
    dispose();
    throw error;
  });
  // The lifecycle owner may inspect or attach this promise after the frame was created.
  void loaded.catch(() => undefined);

  return {
    loaded,
    setPaused(paused) {
      if (disposed) return;
      hostPaused = paused;
      sync();
    },
    dispatchInput: input.dispatch,
    setVolume: audio.setVolume,
    dispose,
  };
}
