import type { ActionFrame, PlayerSettings, Viewport } from '@ogm/contracts';
import type { ExternalTextInputRequest } from '@ogm/contracts/external-game';

import type { ExternalMemfs, ExternalStorage } from '../external/storage.js';
import type { Runtime } from '../core/runtime.js';
import type { ShimHostV1 } from '../shim-core/index.js';
import { beginWasmStartup } from '../shim-core/startup.js';
import { observeFirstFrame } from '../shim-core/web/first-frame.js';
import { createKeyInput } from '../shim-core/web/keys.js';
import { askHostText, createTextInput } from '../shim-core/web/text-input.js';
import { emscriptenFiles, PREBUILT_MAX_PAYLOAD_BYTES, type EmscriptenPrebuiltConfigV1 } from './config.js';
import { capturePrebuiltAudio } from './prebuilt-audio.js';
import { heldKeys, isPress, prebuiltKeys } from './prebuilt-keys.js';
import { loadPrebuiltFactory, readBoundedPayload } from './prebuilt-loader.js';
import { preparePrebuiltMemfs } from './prebuilt-storage.js';
import type { EmscriptenRuntimeV1 } from './runtime.js';
import { fitEmscriptenViewport } from './viewport.js';

type InputFrame = Pick<ActionFrame, 'actions' | 'playerIndex' | 'cancelPending'>;
export type PrebuiltModule = {
  FS?: ExternalMemfs;
  addRunDependency(id: string): void;
  removeRunDependency(id: string): void;
  pauseMainLoop?(): void;
  resumeMainLoop?(): void;
  Browser?: { mainLoop?: { pause(): void; resume(): void } };
  ogmPause?(): void;
  ogmResetFrameTime?(): void;
  ogmPrepareDispose?(): void;
  ogmDispose?(): void;
  callMain?(args: readonly string[]): number | void;
};

export interface PrebuiltBootOptions {
  storage?: Pick<ExternalStorage, 'attachMemfs'>;
  onRenderedFrame?(): void;
  onSaveCheckpoint?(): void;
  onSaveSnapshot?(): void;
  onSaveFailure?(error: unknown): void;
  onStorageAttached?(): void;
  loadClassic?(url: string, signal: AbortSignal): Promise<void>;
  fetchFile?: typeof fetch;
  /** Run a family-specific setup after the native exports exist and before main. */
  onModuleReady?(module: PrebuiltModule): void;
  /** Use a native input bridge in place of the standard synthetic keyboard. */
  onInputFrame?(frame: InputFrame): void;
  /** Subscribe to the preset's validated text-input activation requests. */
  listenTextInput?(receive: (request: ExternalTextInputRequest) => void): () => void;
  onTextInputActive?(active: boolean): void;
  /**
   * The host's own text entry, for a field the game declared. A touchscreen takes the game's request to it: a host that
   * forwards touches never gives the frame the tap an iPhone needs before it shows its keyboard (#4014).
   */
  askText?(options: NonNullable<ExternalTextInputRequest['options']>): Promise<string | null>;
  fitViewport?(view: Viewport): ReturnType<typeof fitEmscriptenViewport>;
  /** Invoke main explicitly after initialization and verify its status. */
  manualMain?: boolean;
}

let inputSerial = 0;
const canvasMarker = 'data-ogm-emscripten-canvas';

function maskGamepads(): () => void {
  const navigator = window.navigator;
  const original = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  const hidden = () => [];
  if (original && !original.configurable) {
    if (!('value' in original) || !original.writable) throw new Error('Cannot mask physical gamepads');
    Object.defineProperty(navigator, 'getGamepads', { value: hidden });
  } else {
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, writable: true, value: hidden });
  }
  const stop = (event: Event) => event.stopImmediatePropagation();
  window.addEventListener('gamepadconnected', stop, true);
  window.addEventListener('gamepaddisconnected', stop, true);
  return () => {
    window.removeEventListener('gamepadconnected', stop, true);
    window.removeEventListener('gamepaddisconnected', stop, true);
    if (navigator.getGamepads !== hidden) return;
    if (original) Object.defineProperty(navigator, 'getGamepads', original);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  };
}

export function bootPrebuilt(
  config: EmscriptenPrebuiltConfigV1,
  host: ShimHostV1<never>,
  options: PrebuiltBootOptions,
  canvas: HTMLCanvasElement,
): EmscriptenRuntimeV1 & { dispatchInput(frame: InputFrame): void } {
  const session = new PrebuiltSession(config, host, options, canvas);
  return {
    startup: session.startup,
    dispatchInput: (frame) => session.guard(() => session.dispatchInput(frame)),
    setPaused: (paused) => session.guard(() => session.setPaused(paused)),
    setVolume: (settings) => session.guard(() => session.setVolume(settings)),
    prepareSaveCapture: () => session.prepareSaveCapture(),
    prepareDispose: () => session.prepareDispose(),
    dispose: () => session.dispose(),
  };
}

class PrebuiltSession {
  readonly startup: Promise<void>;
  private readonly abort = new AbortController();
  private readonly unsubs: (() => void)[] = [];
  /** Kept out of the document, where page listeners would take host keys for a physical keyboard. */
  private readonly target = document.createElement('div');
  private readonly styleBefore: string | null;
  private readonly base: URL;
  private readonly input: ReturnType<typeof createKeyInput>;
  private readonly textInput?: ReturnType<typeof createTextInput>;
  private readonly audio: ReturnType<typeof capturePrebuiltAudio>;
  private readonly actions: Record<string, boolean> = {};
  private startupReport: ReturnType<typeof beginWasmStartup> | undefined;
  private memoryReported = false;
  private module: PrebuiltModule | undefined;
  private releaseStart: (() => void) | undefined;
  private releaseMain: (() => void) | undefined;
  private disposeFactory: (() => void) | undefined;
  private storageHandle: ReturnType<typeof preparePrebuiltMemfs> | undefined;
  private pressed = false;
  private paused = false;
  private initialized = false;
  private started = false;
  private presented = false;
  private pendingFrame = false;
  private disposed = false;
  private rejectStartup: ((error: Error) => void) | undefined;

  constructor(
    private readonly config: EmscriptenPrebuiltConfigV1,
    private readonly host: ShimHostV1<never>,
    private readonly options: PrebuiltBootOptions,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.styleBefore = canvas.getAttribute('style');
    this.base = new URL(`${config.mount}/`, window.location.href);
    this.target.id = `ogm-emscripten-input-${++inputSerial}`;
    this.input = createKeyInput(prebuiltKeys(config.input), performance, window, this.target);
    try {
      this.audio = capturePrebuiltAudio(window, [this.target, canvas]);
    } catch (error) {
      this.input.dispose();
      throw error;
    }
    try {
      this.unsubs.push(maskGamepads());
      canvas.setAttribute(canvasMarker, '');
      this.updateViewport(host.viewport.current());
      this.audio.setVolume({ volume: 1, mute: false, textScale: 1, reduceMotion: false });
      this.audio.setPaused(false);
      this.input.setPaused(false);
      if (options.listenTextInput) {
        const textInput = createTextInput(window, this.input, options.onTextInputActive, canvas);
        const ask = options.askText && askHostText(options.askText, this.input);
        this.textInput = textInput;
        this.unsubs.push(() => textInput.dispose());
        this.unsubs.push(
          options.listenTextInput((request) =>
            this.guard(() => {
              if (request.enabled && request.options && ask && textInput.touchscreen()) ask(request.options);
              else if (request.enabled) textInput.request(request.rect);
              else textInput.release();
            }),
          ),
        );
      }
      this.unsubs.push(host.viewport.onChange((view) => this.guard(() => this.updateViewport(view))));
      this.unsubs.push(host.settings.onChange((settings) => this.guard(() => this.setVolume(settings))));
      this.unsubs.push(host.onInput((frame) => this.guard(() => this.dispatchInput(frame))));
      const send = ((type: string, payload: unknown) => {
        if (type === 'load.progress') host.loadProgress(payload as Parameters<ShimHostV1<never>['loadProgress']>[0]);
        else if (type === 'error') {
          this.memoryReported = true;
          host.reportError?.('startup', 'runtime-out-of-memory');
        }
      }) as Runtime<unknown, unknown>['send'];
      this.startupReport = beginWasmStartup({ send });
      this.unsubs.push(
        observeFirstFrame(() => this.guard(() => this.firstFrame()), {
          canvas,
          onDraw: () =>
            this.guard(() => {
              if (this.disposed || this.paused || !this.started) return;
              if (this.presented) this.options.onRenderedFrame?.();
              else this.firstFrame();
            }),
        }),
      );
    } catch (error) {
      try {
        this.dispose();
      } catch {
        /* Preserve the original startup error. */
      }
      throw error;
    }
    const failure = new Promise<never>((_resolve, reject) => {
      this.rejectStartup = reject;
    });
    this.startup = Promise.race([this.start(), failure]).catch((error: unknown) => {
      this.fail(error instanceof Error ? error : new Error('Prebuilt engine failed'));
      throw error;
    });
    void this.startup.catch(() => undefined);
  }

  guard(action: () => void) {
    try {
      action();
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error('Prebuilt engine failed'));
      throw error;
    }
  }

  private fail(error: Error) {
    if (this.disposed) return;
    this.rejectStartup?.(error);
    try {
      this.startupReport?.fail(error);
    } catch {
      /* Retain the engine failure. */
    }
    try {
      if (!this.memoryReported) this.host.reportError?.(this.presented ? 'runtime' : 'startup');
    } catch {
      /* Retain the engine failure. */
    }
    try {
      this.dispose();
    } catch {
      /* Retain the engine failure. */
    }
  }

  private firstFrame() {
    if (this.disposed || this.presented || !this.started) return;
    if (this.paused) {
      this.pendingFrame = true;
      return;
    }
    this.presented = true;
    this.startupReport?.finish();
    this.host.ready();
    this.options.onRenderedFrame?.();
  }

  private updateViewport(view: Viewport) {
    const box = this.options.fitViewport
      ? this.options.fitViewport(view)
      : fitEmscriptenViewport(view, this.config.viewport);
    if (!box) return;
    const width = box.backingWidth;
    const height = box.backingHeight;
    const changed = this.canvas.width !== width || this.canvas.height !== height;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    Object.assign(this.canvas.style, {
      position: 'fixed',
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    if (changed && this.started) window.dispatchEvent(new Event('resize'));
  }

  setVolume(settings: PlayerSettings) {
    this.audio.setVolume(settings);
  }

  prepareSaveCapture() {
    this.storageHandle?.beforeCapture();
  }

  prepareDispose() {
    if (this.started && !this.disposed) this.module?.ogmPrepareDispose?.();
  }

  dispatchInput(frame: InputFrame) {
    if (this.disposed || frame.playerIndex !== 0 || ('source' in frame && frame.source === 'network')) return;
    if (this.options.onInputFrame) {
      // These engines take input without the key events that `hosted` listens for. A release asks for sound again,
      // because the browser counts a player's first touch only when the finger lifts.
      const pressed = Object.values(frame.actions).some(isPress);
      if (pressed || this.pressed) this.audio.hostPress();
      this.pressed = pressed;
      if (this.started && !this.paused) this.options.onInputFrame(frame);
      return;
    }
    if (frame.cancelPending) {
      for (const key of Object.keys(this.actions)) delete this.actions[key];
    } else Object.assign(this.actions, heldKeys(this.config.input, frame.actions));
    this.input.dispatch({ ...frame, tick: 0, source: 'gamepad', actions: { ...this.actions } });
  }

  setPaused(value: boolean) {
    if (this.disposed || this.paused === value) return;
    this.paused = value;
    this.input.setPaused(value);
    this.textInput?.setPaused(value);
    this.audio.setPaused(value);
    if (value && !this.initialized) this.holdStart();
    if (this.started && this.module) {
      const loop = this.config.runtime.pause === 'browserMainLoop' ? this.module.Browser!.mainLoop! : undefined;
      if (value) {
        this.module.ogmPause?.();
        if (loop) loop.pause();
        else this.module.pauseMainLoop!();
      } else {
        this.module.ogmResetFrameTime!();
        if (loop) loop.resume();
        else this.module.resumeMainLoop!();
      }
    }
    if (!value) {
      queueMicrotask(() => {
        if (this.disposed || this.paused) return;
        try {
          this.guard(() => {
            this.releaseStart?.();
            this.releaseMain?.();
          });
        } catch {
          /* Failure is already reported. */
        }
      });
      if (this.pendingFrame) {
        this.pendingFrame = false;
        this.firstFrame();
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectStartup?.(new DOMException('Prebuilt engine disposed', 'AbortError'));
    this.abort.abort();
    this.releaseStart = undefined;
    this.releaseMain?.();
    this.releaseMain = undefined;
    const module = this.module;
    let failure: { error: unknown } | undefined;
    for (const cleanup of [
      ...this.unsubs.splice(0),
      () => this.startupReport?.finish(),
      () => {
        if (this.started) module?.ogmPrepareDispose?.();
      },
      () => this.storageHandle?.dispose(),
      () => this.input.dispose(),
      () => {
        if (this.started && !this.paused) {
          if (this.config.runtime.pause === 'browserMainLoop') module?.Browser?.mainLoop?.pause();
          else module?.pauseMainLoop?.();
        }
      },
      () => module?.ogmDispose?.(),
      () => this.audio.dispose(),
      () => this.disposeFactory?.(),
    ]) {
      try {
        cleanup();
      } catch (error) {
        failure ??= { error };
      }
    }
    this.canvas.removeAttribute(canvasMarker);
    if (this.styleBefore === null) this.canvas.removeAttribute('style');
    else this.canvas.setAttribute('style', this.styleBefore);
    if (failure) throw failure.error;
  }

  private async start() {
    const payloads: { path: string; bytes: Uint8Array }[] = [];
    let total = 0;
    for (const { path, file } of this.config.runtime.payloads) {
      const response = await (this.options.fetchFile ?? fetch)(new URL(file, this.base).href, {
        signal: this.abort.signal,
      });
      if (!response.ok) throw new Error(`Prebuilt payload unavailable: ${file}`);
      const bytes = await readBoundedPayload(response, PREBUILT_MAX_PAYLOAD_BYTES - total, this.abort.signal);
      total += bytes.byteLength;
      payloads.push({ path, bytes });
    }
    if (this.disposed) return;
    const script = new URL(this.config.runtime.glue, this.base).href;
    const loaded = await loadPrebuiltFactory(
      script,
      this.config.runtime.factoryGlobal,
      this.abort.signal,
      this.options.loadClassic,
    );
    this.disposeFactory = loaded.dispose;
    if (this.disposed) {
      loaded.dispose();
      return;
    }
    const files = emscriptenFiles(this.config);
    const module = await loaded.factory({
      canvas: this.canvas,
      parent: this.target,
      arguments: this.config.args ?? [],
      ...(this.options.manualMain ? { noInitialRun: true } : {}),
      ogmKeyboardElement: `#${this.target.id}`,
      ogmKeyboardTarget: this.target,
      locateFile: (path: string) => {
        const file = files.find((candidate) => path === candidate || path === candidate.split('/').at(-1));
        if (!file) throw new Error(`Undeclared Emscripten sidecar: ${path}`);
        return new URL(file, this.base).href;
      },
      preRun: [(value: PrebuiltModule) => this.guard(() => this.preRun(value, payloads))],
      onRuntimeInitialized: () => this.guard(() => this.runtimeInitialized()),
      onAbort: (reason: unknown) =>
        this.fail(
          reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : 'Prebuilt engine aborted'),
        ),
    });
    if (module !== this.module && module && typeof module === 'object') {
      try {
        (module as PrebuiltModule).ogmDispose?.();
      } catch {
        /* Keep the startup failure if an unexpected module cannot be disposed. */
      }
    }
    if (!this.disposed && (!this.initialized || module !== this.module))
      throw new Error('Prebuilt factory did not initialize');
    if (!this.disposed && this.options.manualMain) {
      while (this.paused && !this.disposed) await new Promise<void>((resolve) => (this.releaseMain = resolve));
      this.releaseMain = undefined;
      if (this.disposed) return;
      if (typeof this.module?.callMain !== 'function') throw new Error('Missing prebuilt main');
      this.started = true;
      const status = this.module.callMain(this.config.args ?? []);
      if (status !== undefined && status !== 0) throw new Error(`Prebuilt main exited with status ${status}`);
    }
  }

  private preRun(module: PrebuiltModule, payloads: { path: string; bytes: Uint8Array }[]) {
    if (this.disposed) {
      if (module !== this.module) {
        this.module = module;
        module.ogmDispose?.();
      }
      throw new Error('Prebuilt engine disposed during startup');
    }
    this.module = module;
    if (
      !module.FS ||
      typeof module.addRunDependency !== 'function' ||
      typeof module.removeRunDependency !== 'function'
    ) {
      throw new Error('Missing prebuilt filesystem or startup dependency hooks');
    }
    const loop = module.Browser?.mainLoop;
    const pauseValid =
      this.config.runtime.pause === 'browserMainLoop'
        ? typeof loop?.pause === 'function' && typeof loop.resume === 'function'
        : typeof module.pauseMainLoop === 'function' && typeof module.resumeMainLoop === 'function';
    if (!pauseValid || typeof module.ogmResetFrameTime !== 'function' || typeof module.ogmDispose !== 'function') {
      throw new Error('Missing prebuilt pause, clock reset or dispose hook');
    }
    const save = this.config.save;
    this.storageHandle = preparePrebuiltMemfs(
      module.FS,
      payloads,
      save && this.options.storage
        ? {
            storage: this.options.storage,
            saveRoot: this.config.runtime.saveRoot,
            saveFiles: save.memfs.files,
            onStorageAttached: () => this.options.onStorageAttached?.(),
            onSnapshot: () => this.options.onSaveSnapshot?.(),
            onCheckpoint: () => this.options.onSaveCheckpoint?.(),
            onError: (error) => this.options.onSaveFailure?.(error),
          }
        : undefined,
    );
    if (this.paused) this.holdStart();
  }

  private holdStart() {
    const module = this.module;
    if (!module || this.disposed || this.started || this.releaseStart) return;
    module.addRunDependency('ogm-start');
    this.releaseStart = () => {
      this.releaseStart = undefined;
      module.removeRunDependency('ogm-start');
    };
  }

  private runtimeInitialized() {
    if (this.disposed || this.paused) throw new Error('Prebuilt engine cannot start while paused or disposed');
    this.options.onModuleReady?.(this.module!);
    this.initialized = true;
    if (!this.options.manualMain) this.started = true;
  }
}
