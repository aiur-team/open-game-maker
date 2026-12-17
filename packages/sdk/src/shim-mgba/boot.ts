import { boot } from '../core/boot.js';
import type { BuildKind } from '../core/runtime.js';
import { beginWasmStartup } from '../shim-core/startup.js';
import { observeFirstFrame } from '../shim-core/web/first-frame.js';
import { createHostInput } from './host-input.js';
import { loadReport } from './load-report.js';
import { createMgbaModule, type MgbaGameConfig } from './module.js';
import { createPlaybackGate } from './playback-gate.js';
import { createSramStore } from './sram.js';
import { installStandaloneHost } from './standalone.js';
import { createStartGate } from './start-gate.js';
import { fitViewport, GBA_SCREEN } from './viewport.js';
import { createVolumeGate } from './volume-gate.js';

export interface MgbaPlaybackControls {
  setFastForwardRatio(ratio: number): void;
  toggleFastForward(active: number): void;
}

type GameManager = MgbaPlaybackControls & {
  simulateInput(player: number, button: number, value: number): void;
  FS: {
    mkdir(path: string): void;
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    analyzePath(path: string): { exists: boolean };
  };
  getSaveFilePath(): string;
  saveSaveFiles(): void;
  loadSaveFiles(): void;
  restart(): void;
};
type Emulator = {
  pause(): void;
  play(): void;
  setVolume(volume: number): void;
  fileName: string;
  started: boolean;
  gameManager: GameManager;
};
type EmulatorWindow = Window & {
  EJS_emulator?: Emulator;
  EJS_beforeStart?: () => Promise<void>;
  [key: `EJS_${string}`]: unknown;
};

export interface MgbaBootOptions<D> extends MgbaGameConfig<D> {
  build: BuildKind;
  /** The ROM, relative to the page. Default `runtime/game.gba`. */
  rom?: string;
  /** The staged EmulatorJS data folder, relative to the page. Default `runtime/data/`. */
  dataPath?: string;
  /** The element the emulator mounts in. Default `#game`. */
  root?: string;
  /** Native framebuffer size. Default the GBA's 240x160. */
  screen?: { width: number; height: number };
  /** Longest wait for the host's startup save restore before the ROM starts anyway. */
  restoreWaitMs?: number;
  /** Apply game playback settings when the core first starts and after a save reload. */
  onPlaybackStarted?(controls: MgbaPlaybackControls): void;
}

/** Longer than the host's 10 s startup-restore deadline: after it, a late restore reloads the running game. */
export const RESTORE_WAIT_MS = 12_000;
const SAVE_DIR = '/data/saves/mGBA';
/** OGM owns controls and menus: EmulatorJS's own bar, pad and start button stay hidden. */
export const MGBA_PAGE_CSS = `html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
.ejs_menu_bar, .ejs_virtualGamepad_parent, .ejs_virtualGamepad_open, .ejs_start_button { display: none !important; }
.ejs_canvas { image-rendering: pixelated; }`;

/**
 * Boot a GBA ROM inside OGM on EmulatorJS's mGBA core. The page needs `<div id="game">` and the runtime staged by
 * `@gm/sdk/shim-mgba/stage`.
 */
export async function bootMgba<D>(options: MgbaBootOptions<D>): Promise<void> {
  const ejs = window as unknown as EmulatorWindow;
  const playback = createPlaybackGate(() => ejs.EJS_emulator);
  const volume = createVolumeGate(() => ejs.EJS_emulator);
  const sram = createSramStore();
  const startGate = createStartGate();
  const playbackStarted = (manager: GameManager | undefined) => {
    if (!manager) return;
    try {
      options.onPlaybackStarted?.({
        setFastForwardRatio: (ratio) => manager.setFastForwardRatio(ratio),
        toggleFastForward: (active) => manager.toggleFastForward(active),
      });
    } catch (error) {
      console.warn('mGBA could not apply game playback settings', error);
    }
  };
  const selector = options.root ?? '#game';
  performance.mark('gm-mgba-load-start');
  installStandaloneHost(options.build);
  // Created after boot, but the engine's pause can arrive during it: a const would throw there (TDZ).
  // eslint-disable-next-line prefer-const
  let input: ReturnType<typeof createHostInput> | undefined;
  let cleanup = () => {};
  const runtime = await boot(
    createMgbaModule(options, {
      dispose: () => cleanup(),
      sram,
      setSettings: volume.setSettings,
      setPaused(paused) {
        if (paused) input?.pause();
        startGate.paused(paused);
        playback.setPaused(paused);
      },
    }),
    { hostOrigin: window.parent === window ? location.origin : undefined, build: options.build, headless: true },
  );
  const hostMenu = runtime.host.capabilities.has('host.menuResume') && runtime.host.capabilities.has('host.pause');
  input = createHostInput(
    (player, button, value) => ejs.EJS_emulator?.gameManager?.simulateInput(player, button, value),
    () => runtime.host.requestPause?.(),
    hostMenu,
  );
  const menuResume = () => input?.menuResume();
  window.addEventListener('gm-menu-resume', menuResume);
  runtime.attachInput({ mapping: { keyboard: {}, touch: 'tap', gamepad: {}, pointerLock: false } });
  runtime.onStep((_dt, frames) => {
    if (!ejs.EJS_emulator?.gameManager) return;
    input?.step(frames);
  });
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) throw new Error(`Missing emulator root ${selector}`);
  const style = document.createElement('style');
  style.textContent = MGBA_PAGE_CSS;
  document.head.append(style);
  root.style.position = 'absolute';
  root.style.margin = '0';
  const touch = window.matchMedia('(pointer: coarse)');
  const resize = () => {
    const current = runtime.host.viewport.current();
    const view = current.w && current.h ? current : { ...current, w: innerWidth, h: innerHeight };
    const bounds = fitViewport(view, touch.matches, options.screen ?? GBA_SCREEN, options.manifest.inputs.controls);
    Object.assign(root.style, {
      width: `${bounds.width}px`,
      height: `${bounds.height}px`,
      left: `${bounds.left}px`,
      top: `${bounds.top}px`,
    });
  };
  const stopViewport = runtime.host.viewport.onChange(resize);
  touch.addEventListener('change', resize);
  window.addEventListener('resize', resize);
  resize();
  let last: number | undefined;
  let frame = 0;
  const tick = (now: number) => {
    runtime.clock.advance(last === undefined ? 0 : Math.min(50, Math.max(0, now - last)));
    last = now;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  runtime.hooks.ready = false;
  startGate.booted(options.restoreWaitMs ?? RESTORE_WAIT_MS);
  const startup = beginWasmStartup(runtime);
  let started = false;
  let drawn = false;
  let signaled = false;
  const maybeReady = () => {
    if (!started || !drawn || signaled) return;
    signaled = true;
    startup.finish();
    playback.firstFrame();
    runtime.hooks.ready = true;
    window.dispatchEvent(new Event('gm-frame-ready'));
    runtime.send('load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: 0 });
    const measure = performance.measure('gm-mgba-load-duration', 'gm-mgba-load-start');
    runtime.send(
      'load.done',
      loadReport(measure.duration, performance.getEntriesByType('resource') as PerformanceResourceTiming[]),
    );
    performance.clearMarks('gm-mgba-load-start');
    performance.clearMeasures('gm-mgba-load-duration');
  };
  const stopObserving = observeFirstFrame(() => {
    drawn = true;
    maybeReady();
  });
  const dataPath = options.dataPath ?? 'runtime/data/';
  Object.assign(ejs, {
    EJS_player: selector,
    EJS_gameUrl: options.rom ?? 'runtime/game.gba',
    EJS_core: 'mgba',
    EJS_pathtodata: dataPath,
    EJS_startOnLoaded: true,
    EJS_DEBUG_XX: true,
    EJS_disableDatabases: true,
    EJS_disableLocalStorage: true,
    EJS_forceLegacyCores: true,
    EJS_noAutoFocus: true,
    EJS_onRuntimeError: startup.fail,
    EJS_onGameStart: () => {
      resize();
      const canvas = document.querySelector<HTMLCanvasElement>('.ejs_canvas');
      if (canvas) {
        // With no OGM menu, Esc is the game's START.
        const keyboard = { ...(hostMenu ? {} : { Escape: 'start' }), ...options.manifest.controlBindings };
        runtime.attachInput({
          canvas,
          escapeAsAction: !hostMenu,
          mapping: { keyboard, touch: 'tap', gamepad: {}, pointerLock: false },
        });
        canvas.addEventListener('pointerdown', () => canvas.focus());
        canvas.focus();
      }
      sram.started();
      started = true;
      volume.started();
      playbackStarted(ejs.EJS_emulator?.gameManager);
      maybeReady();
    },
    // Runs after the core mounts its file system and before it loads the ROM, which reads its save then.
    EJS_beforeStart: async () => {
      await startGate.ready;
      const emulator = ejs.EJS_emulator!;
      const manager = emulator.gameManager;
      // RetroArch sorts saves into a folder named after the core; the path is only queryable once running.
      const startPath = `${SAVE_DIR}/${emulator.fileName.replace(/\.[^./]+$/, '')}.srm`;
      sram.attach({
        write: (bytes) => {
          if (!manager.FS.analyzePath(SAVE_DIR).exists) manager.FS.mkdir(SAVE_DIR);
          manager.FS.writeFile(emulator.started ? manager.getSaveFilePath() : startPath, bytes);
        },
        flush: () => {
          manager.saveSaveFiles();
          const path = manager.getSaveFilePath();
          return manager.FS.analyzePath(path).exists ? manager.FS.readFile(path) : null;
        },
        reload: () => {
          manager.loadSaveFiles();
          manager.restart();
          playbackStarted(manager);
        },
      });
    },
  });
  const script = document.createElement('script');
  script.src = new URL(`${dataPath}loader.js`, document.baseURI).toString();
  script.onerror = () => startup.fail(new Error('Failed to load emulator'));
  const pagehide = (event: PageTransitionEvent) => {
    if (!event.persisted) cleanup();
  };
  cleanup = () => {
    signaled = true;
    startup.finish();
    stopObserving();
    cancelAnimationFrame(frame);
    input?.dispose();
    stopViewport();
    window.removeEventListener('pagehide', pagehide);
    window.removeEventListener('gm-menu-resume', menuResume);
    touch.removeEventListener('change', resize);
    window.removeEventListener('resize', resize);
    script.remove();
  };
  window.addEventListener('pagehide', pagehide);
  document.body.append(script);
}
