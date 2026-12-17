import type { ActionFrame, GameManifest, PlayerSettings, Viewport } from '@ogm/contracts';

import type { ShimHostV1, ShimRuntimeV1 } from '../shim-core/contract.js';
import type { EmscriptenPrebuiltConfigV1 } from '../shim-emscripten/config.js';
import type { PrebuiltBootOptions } from '../shim-emscripten/prebuilt.js';
import { bootEmscripten } from '../shim-emscripten/runtime.js';
import { RESTORE_WAIT_MS, type MgbaPlaybackControls } from './boot.js';
import { createKeypad } from './keypad.js';
import type { MgbaSave, SramStore } from './module.js';
import { connectMgbaNative } from './prebuilt-native.js';
import { createMgbaSavePort } from './save.js';
import { createSramStore } from './sram.js';
import { fitViewport, GBA_SCREEN } from './viewport.js';

export interface MgbaV1Config {
  prebuilt: EmscriptenPrebuiltConfigV1;
  /** The staged ROM's absolute MEMFS path, also declared in prebuilt.runtime.payloads. */
  romPath: string;
  controls?: GameManifest['inputs']['controls'];
  restoreWaitMs?: number;
  onPlaybackStarted?(controls: MgbaPlaybackControls): void;
}

export type MgbaV1Runtime = ShimRuntimeV1<MgbaSave> & { readonly startup: Promise<void> };

type InternalOptions = Pick<PrebuiltBootOptions, 'loadClassic' | 'fetchFile' | 'onRenderedFrame'> & {
  sram?: SramStore;
  save?: ReturnType<typeof createMgbaSavePort>;
  checkpoint?(): void;
  saveFailed?(error: unknown): void;
  /** An attached editor module owns the SRAM poll and visibility checkpoint. */
  monitorSave?: boolean;
};

function validateConfig(config: MgbaV1Config): void {
  const runtime = config.prebuilt.runtime;
  if (!/^\/[a-z0-9][a-z0-9._-]*\.(gba|gbc|gb)$/iu.test(config.romPath)) throw new Error('Invalid mGBA ROM path');
  if (
    runtime.factoryGlobal !== 'EJS_Runtime' ||
    runtime.pause !== 'pauseMainLoop' ||
    runtime.saveRoot !== '/data/saves/mGBA' ||
    !runtime.payloads.some(({ path }) => path === config.romPath) ||
    config.prebuilt.save ||
    Object.keys(config.prebuilt.input).length
  )
    throw new Error('Invalid mGBA prebuilt profile');
  const wait = config.restoreWaitMs ?? RESTORE_WAIT_MS;
  if (!Number.isFinite(wait) || wait < 0 || wait > 2_147_483_647) throw new Error('Invalid mGBA restore timeout');
}

async function restoreBeforeBoot(
  host: ShimHostV1<MgbaSave>,
  save: ReturnType<typeof createMgbaSavePort>,
  signal: AbortSignal,
  timeout: number,
): Promise<{ late?: Promise<import('@ogm/contracts').SaveData<MgbaSave> | undefined> }> {
  const restore = host.startupRestore;
  if (!restore) return {};
  if (restore.kind === 'available') {
    save.restore(restore.save);
    return {};
  }
  const timeoutValue = Symbol('restore timeout');
  const pending = restore.wait();
  let timer: ReturnType<typeof setTimeout>;
  let cancel = () => {};
  const deadline = new Promise<typeof timeoutValue>((resolve, reject) => {
    timer = setTimeout(() => resolve(timeoutValue), timeout);
    cancel = () => reject(new DOMException('mGBA disposed during startup restore', 'AbortError'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    let restored: Awaited<typeof pending> | typeof timeoutValue;
    try {
      restored = await Promise.race([pending, deadline]);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'TimeoutError') throw error;
      restored = timeoutValue;
    }
    if (restored === timeoutValue) {
      if (!restore.releaseHold || !restore.late)
        throw new DOMException('mGBA startup restore timed out while held', 'TimeoutError');
      restore.releaseHold();
      const late = restore.late();
      // A separate host restore promise can reject before the engine finishes loading.
      void late.catch(() => undefined);
      return { late };
    }
    if (restored) save.restore(restored);
    return {};
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', cancel);
  }
}

function applyLateSave(
  snapshot: import('@ogm/contracts').SaveData<MgbaSave>,
  save: ReturnType<typeof createMgbaSavePort>,
  engine: ReturnType<typeof bootEmscripten>,
  input: ReturnType<typeof createKeypad>,
  isPaused: () => boolean,
  host: ShimHostV1<MgbaSave>,
  options: InternalOptions,
) {
  const wasPaused = isPaused();
  if (!wasPaused) {
    input.release();
    engine.setPaused(true);
  }
  try {
    save.restore(snapshot);
  } catch (error) {
    if (options.saveFailed) options.saveFailed(error);
    else host.reportError?.('runtime');
  } finally {
    if (!wasPaused && !isPaused() && save.isSafe?.() !== false) engine.setPaused(false);
  }
}

function fitted(view: Viewport, controls: MgbaV1Config['controls']) {
  const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const current = view.w && view.h ? view : { ...view, w: innerWidth, h: innerHeight };
  const box = fitViewport(current, touch, GBA_SCREEN, controls);
  if (box.width <= 0 || box.height <= 0) return;
  const dpr = Number.isFinite(current.dpr) && current.dpr > 0 ? current.dpr : 1;
  return {
    ...box,
    backingWidth: Math.max(1, Math.round(box.width * dpr)),
    backingHeight: Math.max(1, Math.round(box.height * dpr)),
  };
}

function prebuiltHost(host: ShimHostV1<MgbaSave>, ready: () => void): ShimHostV1<never> {
  return {
    capabilities: host.capabilities,
    viewport: {
      current: () => host.viewport.current(),
      onChange(callback) {
        const stop = host.viewport.onChange(callback);
        const resize = () => callback(host.viewport.current());
        const touch = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : undefined;
        window.addEventListener('resize', resize);
        touch?.addEventListener('change', resize);
        return () => {
          stop();
          window.removeEventListener('resize', resize);
          touch?.removeEventListener('change', resize);
        };
      },
    },
    settings: host.settings,
    onInput: (callback) => host.onInput(callback),
    loadProgress: (progress) => host.loadProgress(progress),
    ready,
    ...(host.reportError ? { reportError: (kind, code) => host.reportError?.(kind, code) } : {}),
  };
}

function pollSram(sram: SramStore, options: InternalOptions, host: ShimHostV1<MgbaSave>): void {
  try {
    if (sram.refresh()) options.checkpoint?.();
  } catch (error) {
    if (options.saveFailed) options.saveFailed(error);
    else host.reportError?.('runtime');
  }
}

type MgbaState = {
  engine?: ReturnType<typeof bootEmscripten>;
  native?: ReturnType<typeof connectMgbaNative>;
  timer?: ReturnType<typeof setInterval>;
  settings?: PlayerSettings;
  paused: boolean;
  disposed: boolean;
  initialized: boolean;
  presented: boolean;
  reported: boolean;
};

async function startMgba(args: {
  config: MgbaV1Config;
  host: ShimHostV1<MgbaSave>;
  options: InternalOptions;
  sram: SramStore;
  save: ReturnType<typeof createMgbaSavePort>;
  abort: AbortController;
  state: MgbaState;
  input: ReturnType<typeof createKeypad>;
  poll(): void;
  visibility(): void;
  reportReady(): void;
  dispose(): void;
}): Promise<void> {
  const { config, host, options, sram, save, abort, state, input, poll, visibility, reportReady, dispose } = args;
  let engineReady = false;
  try {
    host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    const restore = await restoreBeforeBoot(host, save, abort.signal, config.restoreWaitMs ?? RESTORE_WAIT_MS);
    if (state.disposed) throw new DOMException('mGBA disposed during startup', 'AbortError');
    state.engine = bootEmscripten(
      { ...config.prebuilt, args: [config.romPath], viewport: GBA_SCREEN },
      prebuiltHost(host, () => {
        state.presented = true;
        reportReady();
      }),
      {
        ...options,
        manualMain: true,
        fitViewport: (view) => fitted(view, config.controls),
        onModuleReady(module) {
          state.native = connectMgbaNative(module, config.romPath, sram, config.onPlaybackStarted);
          const canvas = document.getElementById(config.prebuilt.canvasId);
          if (canvas instanceof HTMLCanvasElement) canvas.style.imageRendering = 'pixelated';
        },
        onInputFrame(frame) {
          input.accept({ tick: 0, source: 'gamepad', ...frame });
        },
      },
    );
    state.engine.setPaused(state.paused);
    if (state.settings) state.engine.setVolume(state.settings);
    await state.engine.startup;
    engineReady = true;
    if (state.disposed) throw new DOMException('mGBA disposed during startup', 'AbortError');
    sram.started();
    save.started();
    state.native?.start(!state.paused);
    state.native?.playbackStarted();
    if (options.monitorSave !== false) {
      state.timer = setInterval(poll, 1000);
      document.addEventListener('visibilitychange', visibility);
      if (document.visibilityState === 'hidden') poll();
    }
    state.initialized = true;
    reportReady();
    if (restore.late) {
      void restore.late
        .then((snapshot) => {
          if (!state.disposed && snapshot && state.engine)
            applyLateSave(snapshot, save, state.engine, input, () => state.paused, host, options);
        })
        .catch((error: unknown) => {
          if (state.disposed) return;
          if (options.saveFailed) options.saveFailed(error);
          else host.reportError?.('runtime');
        });
    }
  } catch (error) {
    if (!state.disposed) {
      if (!state.engine || engineReady) {
        try {
          host.reportError?.('startup');
        } catch {
          /* Preserve the original startup failure. */
        }
      }
      try {
        dispose();
      } catch {
        /* Preserve the original startup failure. */
      }
    }
    throw error;
  }
}

/** Boot the pinned mGBA core using the shared prebuilt runtime. */
export function bootMgbaV1(
  config: MgbaV1Config,
  host: ShimHostV1<MgbaSave>,
  options: InternalOptions = {},
): MgbaV1Runtime {
  validateConfig(config);
  const sram = options.sram ?? createSramStore();
  const save = options.save ?? createMgbaSavePort(sram);
  const abort = new AbortController();
  const state: MgbaState = { paused: false, disposed: false, initialized: false, presented: false, reported: false };
  const input = createKeypad((player, button, value) => state.native?.input(player, button, value), 0, true);
  const poll = () => pollSram(sram, options, host);
  const visibility = () => {
    if (document.visibilityState === 'hidden') poll();
  };
  const blur = () => {
    try {
      input.release();
    } catch {
      host.reportError?.('runtime');
    }
  };
  window.addEventListener('blur', blur);
  const reportReady = () => {
    if (!state.disposed && state.initialized && state.presented && !state.reported) {
      state.reported = true;
      host.ready();
    }
  };
  const dispose = () => {
    if (state.disposed) return;
    state.disposed = true;
    abort.abort();
    clearInterval(state.timer);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('blur', blur);
    try {
      input.release();
    } finally {
      try {
        state.engine?.dispose();
      } finally {
        save.dispose();
      }
    }
  };
  const startup = startMgba({
    config,
    host,
    options,
    sram,
    save,
    abort,
    state,
    input,
    poll,
    visibility,
    reportReady,
    dispose,
  });
  void startup.catch(() => undefined);
  return {
    startup,
    dispatchInput(frame: ActionFrame) {
      state.engine?.dispatchInput(frame);
    },
    setPaused(value) {
      if (state.disposed) return;
      if (!value && save.isSafe?.() === false) return;
      state.paused = value;
      if (value) {
        try {
          input.release();
          if (options.monitorSave !== false) poll();
        } finally {
          state.engine?.setPaused(true);
        }
      } else {
        state.engine?.setPaused(false);
      }
    },
    setVolume(value) {
      state.settings = value;
      state.engine?.setVolume(value);
    },
    captureSave() {
      if (!save.canCapture()) throw new Error('mGBA save is unavailable');
      return save.capture();
    },
    dispose,
  };
}
