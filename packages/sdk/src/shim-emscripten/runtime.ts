import type { ActionFrame, ActionValue, PlayerSettings, Viewport } from '@ogm/contracts';

import type { ExternalMemfs, ExternalStorage } from '../external/storage.js';
import type { ShimHostV1, ShimRuntimeV1 } from '../shim-core/index.js';
import { emscriptenConfigV1Schema, type EmscriptenBindingV1, type EmscriptenConfigV1 } from './config.js';

export const emscriptenCapabilities = { input: true, audio: true, saves: false } as const;

export type EmscriptenRuntimeV1 = ShimRuntimeV1<never, typeof emscriptenCapabilities> & {
  /** Settles after compilation, preload, and the first invocation of main. */
  readonly startup: Promise<void>;
};

interface EmscriptenModule {
  readonly FS?: ExternalMemfs;
  callMain(args: readonly string[]): number | void;
  _ogm_emscripten_configure(virtualPad: number): void;
  _ogm_emscripten_pause(paused: number): void;
  _ogm_emscripten_audio_backend(): number;
  _ogm_emscripten_audio(gain: number, paused: number): void;
  _ogm_emscripten_resize(width: number, height: number): void;
  _ogm_emscripten_dispose(): void;
  _ogm_sdl_key(scancode: number, keycode: number, down: number): void;
  _ogm_sdl_pad_button(button: number, down: number): void;
  _ogm_sdl_pad_axis(axis: number, value: number): void;
}

interface FactoryOptions {
  canvas: HTMLCanvasElement;
  noInitialRun: true;
  locateFile(path: string): string;
  monitorRunDependencies(remaining: number): void;
  onAbort(reason: unknown): void;
  ogmFramePresented(): void;
  ogmSaveCheckpoint(): void;
}

type LoadFactory = (url: string) => Promise<{ default(options: FactoryOptions): Promise<EmscriptenModule> }>;
type ShimInputFrame = Pick<ActionFrame, 'actions' | 'playerIndex' | 'cancelPending'>;

interface BootOptions {
  loadFactory?: LoadFactory;
  storage?: Pick<ExternalStorage, 'attachMemfs'>;
  onRenderedFrame?(): void;
  onSaveCheckpoint?(): void;
}

const bridgeExports = [
  'callMain',
  '_ogm_emscripten_configure',
  '_ogm_emscripten_pause',
  '_ogm_emscripten_audio_backend',
  '_ogm_emscripten_audio',
  '_ogm_emscripten_resize',
  '_ogm_emscripten_dispose',
  '_ogm_sdl_key',
  '_ogm_sdl_pad_button',
  '_ogm_sdl_pad_axis',
] as const;

const canvasMarker = 'data-ogm-emscripten-canvas';

export function bootEmscripten(
  raw: EmscriptenConfigV1,
  host: ShimHostV1<never>,
  options: BootOptions = {},
): EmscriptenRuntimeV1 & { dispatchInput(frame: ShimInputFrame): void } {
  const config = emscriptenConfigV1Schema.parse(raw);
  if (Boolean(config.save) !== Boolean(options.storage) || host.startupRestore) {
    throw new Error('Emscripten startup restore requires the shared shim save backend');
  }
  const canvas = document.getElementById(config.canvasId);
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error(`Missing Emscripten canvas: ${config.canvasId}`);
  if (document.querySelector(`[${canvasMarker}]`)) throw new Error('An Emscripten canvas is already attached');
  const session = new EmscriptenSession(config, host, options, canvas);
  return {
    startup: session.startup,
    setPaused: (value) => session.setPaused(value),
    dispatchInput: (frame) => session.guard(() => session.dispatchInput(frame)),
    setVolume: (settings) => session.guard(() => session.setVolume(settings)),
    dispose: () => session.dispose(),
  };
}

class EmscriptenSession {
  readonly startup: Promise<void>;
  private readonly factoryUrl: string;
  private readonly sidecars: Map<string, string>;
  private readonly bindings: Map<string, EmscriptenBindingV1>;
  private readonly styleBefore: string | null;
  private readonly pressed = new Map<string, readonly [number, number]>();
  private readonly unsubs: (() => void)[] = [];
  private module: EmscriptenModule | undefined;
  private paused = false;
  private started = false;
  private disposed = false;
  private presented = false;
  private terminalFailure = false;
  private startupSettled = false;
  private rejectStartup: ((error: Error) => void) | undefined;
  private nativeSizeApplied = false;
  private volume = 1;
  private releaseStart: (() => void) | undefined;
  private latestViewport: Viewport;

  constructor(
    private readonly config: EmscriptenConfigV1,
    private readonly host: ShimHostV1<never>,
    private readonly options: BootOptions,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.styleBefore = canvas.getAttribute('style');
    const base = new URL(`${config.mount}/`, window.location.href);
    this.factoryUrl = new URL(config.files.factory, base).href;
    this.sidecars = new Map(
      [config.files.wasm, config.files.data].flatMap((path) =>
        path ? [[path.split('/').at(-1)!, new URL(path, base).href]] : [],
      ),
    );
    this.bindings = new Map(Object.entries(config.input));
    this.latestViewport = host.viewport.current();
    const startupFailure = new Promise<never>((_resolve, reject) => {
      this.rejectStartup = reject;
    });
    void startupFailure.catch(() => undefined);
    try {
      canvas.setAttribute(canvasMarker, '');
      this.updateViewport(this.latestViewport);
      this.unsubs.push(host.viewport.onChange((view) => this.guard(() => this.updateViewport(view))));
      this.unsubs.push(host.settings.onChange((settings) => this.guard(() => this.setVolume(settings))));
      this.unsubs.push(host.onInput((frame) => this.guard(() => this.dispatchInput(frame))));
    } catch (error) {
      this.fail();
      throw error;
    }
    this.startup = Promise.race([this.start(), startupFailure]).then(
      () => {
        if (this.terminalFailure) {
          this.fail();
          throw new Error('The game engine could not start.');
        }
        this.startupSettled = true;
      },
      (error: unknown) => {
        this.fail();
        throw error;
      },
    );
    // The owner can await startup after attaching its pause/teardown hooks.
    void this.startup.catch(() => undefined);
  }

  private releaseInput() {
    if (this.module) {
      for (const action of this.pressed.keys()) applyBinding(this.module, this.bindings.get(action)!, 0, 0);
    }
    this.pressed.clear();
  }

  guard(action: () => void) {
    try {
      action();
    } catch (error) {
      this.fail();
      throw error;
    }
  }

  private updateViewport(view: Viewport) {
    this.latestViewport = view;
    const size = fitCanvas(view, this.config.viewport);
    if (!size) return;
    const changed = this.canvas.width !== size.backingWidth || this.canvas.height !== size.backingHeight;
    if (this.started && this.module && (changed || !this.nativeSizeApplied)) {
      this.module._ogm_emscripten_resize(size.backingWidth, size.backingHeight);
      this.nativeSizeApplied = true;
    }
    if (this.canvas.width !== size.backingWidth) this.canvas.width = size.backingWidth;
    if (this.canvas.height !== size.backingHeight) this.canvas.height = size.backingHeight;
    Object.assign(this.canvas.style, {
      position: 'fixed',
      left: `${size.left}px`,
      top: `${size.top}px`,
      width: `${size.width}px`,
      height: `${size.height}px`,
    });
  }

  private setAudio() {
    this.module?._ogm_emscripten_audio(this.paused ? 0 : this.volume, Number(this.paused));
  }

  setVolume(settings: PlayerSettings) {
    this.volume = settings.mute ? 0 : Math.max(0, Math.min(1, Number.isFinite(settings.volume) ? settings.volume : 0));
    this.setAudio();
  }

  dispatchInput(frame: ShimInputFrame) {
    if (this.disposed || this.paused || !this.started || !this.module || frame.playerIndex !== 0) return;
    if (frame.cancelPending) {
      this.releaseInput();
      return;
    }
    for (const [action, value] of Object.entries(frame.actions)) {
      const binding = this.bindings.get(action);
      if (!binding) continue;
      const [x, y] = inputValue(binding, value);
      const [oldX, oldY] = this.pressed.get(action) ?? [0, 0];
      if (oldX === x && oldY === y) continue;
      applyBinding(this.module, binding, x, y);
      if (x === 0 && y === 0) this.pressed.delete(action);
      else this.pressed.set(action, [x, y]);
    }
  }

  setPaused(value: boolean) {
    if (this.disposed || this.paused === value) return;
    this.paused = value;
    try {
      if (this.paused) {
        try {
          this.releaseInput();
        } finally {
          if (this.started) this.module?._ogm_emscripten_pause(1);
        }
        this.setAudio();
      } else {
        this.setAudio();
        if (this.started) this.module?._ogm_emscripten_pause(0);
        this.releaseStart?.();
      }
    } catch (error) {
      this.fail();
      throw error;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseStart?.();
    const closing = this.module;
    let failure: { error: unknown } | undefined;
    for (const cleanup of [
      ...this.unsubs.splice(0),
      () => this.releaseInput(),
      () => closing?._ogm_emscripten_dispose(),
    ]) {
      try {
        cleanup();
      } catch (error) {
        failure ??= { error };
      }
    }
    this.module = undefined;
    this.pressed.clear();
    this.canvas.removeAttribute(canvasMarker);
    if (this.styleBefore === null) this.canvas.removeAttribute('style');
    else this.canvas.setAttribute('style', this.styleBefore);
    if (failure) throw failure.error;
  }

  private fail() {
    if (this.disposed) return;
    this.terminalFailure = true;
    if (!this.startupSettled) this.rejectStartup?.(new Error('The game engine could not start.'));
    try {
      this.host.reportError?.(this.presented ? 'runtime' : 'startup');
    } catch {
      // Host reporting cannot prevent teardown.
    }
    try {
      this.dispose();
    } catch {
      // Retain the original engine failure.
    }
  }

  private factoryOptions(): FactoryOptions {
    let largestPending = 0;
    return {
      canvas: this.canvas,
      noInitialRun: true,
      locateFile: (path) => {
        const url = this.sidecars.get(path);
        if (!url) throw new Error(`Undeclared Emscripten sidecar: ${path}`);
        return url;
      },
      monitorRunDependencies: (remaining) => {
        if (this.disposed || this.presented || !Number.isSafeInteger(remaining) || remaining < 0) return;
        largestPending = Math.max(largestPending, remaining);
        this.host.loadProgress({
          phase: 'boot',
          loaded: largestPending - remaining,
          total: largestPending,
          cachedBytes: 0,
        });
      },
      onAbort: () => {
        this.terminalFailure = true;
        if (!this.startupSettled) this.rejectStartup?.(new Error('The game engine could not start.'));
        queueMicrotask(() => this.fail());
      },
      ogmFramePresented: () => {
        if (this.disposed || this.paused || !this.started) return;
        if (!this.presented) {
          this.presented = true;
          this.host.ready();
        }
        this.options.onRenderedFrame?.();
      },
      ogmSaveCheckpoint: () => {
        if (!this.disposed && this.started) this.options.onSaveCheckpoint?.();
      },
    };
  }

  private async start() {
    this.host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    const loadFactory: LoadFactory = this.options.loadFactory ?? ((url) => import(/* @vite-ignore */ url));
    const { default: createModule } = await loadFactory(this.factoryUrl);
    if (this.disposed) return;
    if (typeof createModule !== 'function') throw new Error('Emscripten factory must be a default ES module export');
    const loaded = await createModule(this.factoryOptions());
    for (const name of bridgeExports) {
      if (typeof loaded[name] !== 'function') {
        loaded._ogm_emscripten_dispose?.();
        throw new Error(`Missing Emscripten bridge export: ${name}`);
      }
    }
    if (this.disposed) {
      loaded._ogm_emscripten_dispose();
      return;
    }
    this.module = loaded;
    if (this.options.storage) {
      if (!loaded.FS) throw new Error('Missing Emscripten MEMFS export');
      // The external session has already accepted the host restore. Attach after preload and before main.
      this.options.storage.attachMemfs(loaded.FS);
    }
    if (loaded._ogm_emscripten_audio_backend() !== Number(this.config.audio === 'openal')) {
      throw new Error(`Emscripten audio backend does not match config: ${this.config.audio}`);
    }
    const hasVirtualPad = [...this.bindings.values()].some((binding) => binding.kind !== 'key');
    loaded._ogm_emscripten_configure(Number(hasVirtualPad));
    while (this.paused && !this.disposed) await new Promise<void>((resolve) => (this.releaseStart = resolve));
    this.releaseStart = undefined;
    if (this.disposed) return;
    this.setAudio();
    this.started = true;
    const status = loaded.callMain(this.config.args ?? []);
    if (status !== undefined && status !== 0) throw new Error(`Emscripten main exited with status ${status}`);
    if (!this.disposed) this.updateViewport(this.latestViewport);
  }
}

function inputValue(binding: EmscriptenBindingV1, value: ActionValue): readonly [number, number] {
  if (binding.kind === 'key' || binding.kind === 'pad-button') return [Number(value === true), 0];
  if (binding.kind === 'pad-axis') return [typeof value === 'number' ? sdlAxis(value) : 0, 0];
  return typeof value === 'object' && value !== null ? [sdlAxis(value.x), sdlAxis(value.y)] : [0, 0];
}

function sdlAxis(value: number) {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-1, Math.min(1, value));
  return Math.round(clamped * (clamped < 0 ? 32768 : 32767));
}

function applyBinding(module: EmscriptenModule, binding: EmscriptenBindingV1, x: number, y: number) {
  switch (binding.kind) {
    case 'key':
      module._ogm_sdl_key(binding.scancode, binding.keycode, x);
      break;
    case 'pad-button':
      module._ogm_sdl_pad_button(binding.button, x);
      break;
    case 'pad-axis':
      module._ogm_sdl_pad_axis(binding.axis, x);
      break;
    case 'pad-stick':
      module._ogm_sdl_pad_axis(binding.xAxis, x);
      module._ogm_sdl_pad_axis(binding.yAxis, y);
      break;
  }
}

function fitCanvas(view: Viewport, screen: EmscriptenConfigV1['viewport']) {
  const { top, left, bottom, right } = view.safe;
  if (![view.w, view.h, top, left, bottom, right].every((value) => Number.isFinite(value) && value >= 0)) return;
  const availableWidth = view.w - left - right;
  const availableHeight = view.h - top - bottom;
  const fit = Math.min(availableWidth / screen.width, availableHeight / screen.height);
  if (fit <= 0) return;
  const width = screen.width * fit;
  const height = screen.height * fit;
  const dpr = Math.min(2, Number.isFinite(view.dpr) && view.dpr > 0 ? view.dpr : 1);
  return {
    width,
    height,
    left: left + (availableWidth - width) / 2,
    top: top + (availableHeight - height) / 2,
    backingWidth: Math.max(1, Math.floor(width * dpr)),
    backingHeight: Math.max(1, Math.floor(height * dpr)),
  };
}
