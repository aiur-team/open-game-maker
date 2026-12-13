import type { GameInstance, GameManifest, HostApi, PlayerSettings, SaveData, Viewport } from '@ogm/contracts';
import type { GameToHost } from '@ogm/contracts/bridge';
import { ImportedSaveCompatibilitySchema, sameImportedSaveCompatibility } from '@ogm/contracts/browser';
import { MAX_PLAYERS } from '@ogm/contracts/input';
import { z } from 'zod';

import { boot } from '../core/boot.js';
import type { BuildKind, Runtime } from '../core/runtime.js';
import { loadReport } from '../shim-mgba/load-report.js';
import { installStandaloneHost } from '../shim-mgba/standalone.js';
import { createExternalInput, type ExternalInput } from './input.js';
import { createExternalStorage, type ExternalStorage, type ExternalStorageConfig } from './storage.js';

export interface ExternalGameContext {
  host: HostApi;
  /** Report the first visible game frame, not merely an initialized canvas or downloaded assets. */
  firstFrame(): void;
  /** Notify the SDK immediately after each external render for screenshots and frame listeners. */
  renderedFrame(): void;
  /** Report genuine download or initialization progress while startup is still in flight. */
  progress(value: Extract<GameToHost, { t: 'load.progress' }>['payload']): void;
  /** Attach the canvas if the game creates it during startup. */
  attachCanvas(canvas: HTMLCanvasElement): void;
  /** Check this after asynchronous startup before advancing the simulation. */
  isPaused(): boolean;
  signal: AbortSignal;
  /** Scoped data is available before the adapter evaluates or starts upstream code. */
  storage?: ExternalStorage;
}

/** Game-specific hooks. The game must pause simulation, workers and audio, and hide its duplicate pause menu. */
export interface ExternalGameAdapter {
  start(context: ExternalGameContext): void | Promise<void>;
  /** Safe as soon as start is called, including while its promise is pending. */
  pause(): void;
  resume(): void;
  dispose(): void;
  input: ExternalInput;
  storage?: {
    config: ExternalStorageConfig;
    /** Finish the engine's native checkpoint before the SDK captures its declared files. */
    beforeCapture?(): void | Promise<void>;
    canCapture?(): boolean;
  };
  settings?(settings: PlayerSettings): void;
  viewport?(viewport: Viewport): void;
  /** JSON-safe simulation state with a monotonic simulation tick, for pause conformance only. */
  state?(): { tick: number; [key: string]: unknown };
}

export interface ExternalGameOptions {
  manifest: GameManifest;
  adapter: ExternalGameAdapter;
  build: BuildKind;
  hostOrigin?: string;
  /** Existing canvas for the SDK keyboard mapping; omit when the game receives only host action frames. */
  canvas?: HTMLCanvasElement;
}

const emptyDesign = z
  .object({
    schemaVersion: z.literal(1).default(1),
    globals: z.looseObject({}).prefault({}),
    entities: z.record(z.string(), z.never()).default({}),
  })
  .prefault({});
type EmptyDesign = z.infer<typeof emptyDesign>;

/** Boot an existing game through the SDK while keeping its source and build in its own repository. */
export async function bootExternalGame(options: ExternalGameOptions): Promise<Runtime<EmptyDesign, unknown>> {
  const { adapter } = options;
  if (options.manifest.saves && !adapter.storage)
    throw new Error('External saves require a game-specific save integration');
  if (options.manifest.deterministic) throw new Error('External replay requires a game-specific restore integration');
  if (options.manifest.net) throw new Error('External multiplayer requires a game-specific network integration');
  if (options.manifest.scenarios?.length) throw new Error('External scenarios require a game-specific integration');
  const storageConfig = adapter.storage?.config;
  const compatibility = storageConfig && ImportedSaveCompatibilitySchema.parse(storageConfig.compatibility);
  if (storageConfig && compatibility) {
    const { saveSchema, importedSave } = options.manifest;
    if (saveSchema !== undefined && saveSchema !== storageConfig.saveSchemaVersion) {
      throw new Error('External save manifest schema does not match the storage declaration');
    }
    if (importedSave && !sameImportedSaveCompatibility(importedSave, compatibility)) {
      throw new Error('External save manifest compatibility does not match the storage declaration');
    }
  }
  const manifest: GameManifest = {
    ...options.manifest,
    ...(storageConfig && compatibility
      ? {
          saves: true,
          manualSaveSlots: false,
          saveSchema: storageConfig.saveSchemaVersion,
          importedSave: compatibility,
        }
      : {}),
    inputs: {
      ...options.manifest.inputs,
      ...(adapter.input.pauseAction ? { externalPauseAction: adapter.input.pauseAction } : {}),
      ...(adapter.input.gamepad ? { externalGamepadMappings: adapter.input.gamepad } : {}),
    },
    capabilities: [
      ...new Set([
        ...options.manifest.capabilities.filter((capability) => capability !== 'external-state-probe'),
        'external-game',
        'no-snapshot',
        ...(adapter.state ? ['external-state-probe'] : []),
      ]),
    ],
    palette: { categories: [], items: [] },
    tools: [],
    gizmos: {},
    controls: [],
    editorPanels: [],
  };
  // Validate the mapping before starting or creating the bridge.
  createExternalInput(manifest, adapter.input, undefined, () => 0);
  const standalonePreview = !options.hostOrigin && window.parent === window;
  if (standalonePreview) installStandaloneHost(options.build);
  const abort = new AbortController();
  const startedAt = performance.now();
  let paused = false;
  let started = false;
  let restoring = false;
  let initialized = false;
  let active = false;
  let disposed = false;
  let lastSettings: PlayerSettings | undefined;
  let lastViewport: Viewport | undefined;
  const storage = storageConfig && createExternalStorage(storageConfig);
  let lastSave: SaveData<unknown> | undefined;
  let begin = () => {};
  let release = () => {};
  let cleanup = () => {};
  let flushMenuResume = () => {};
  function resumeEngine() {
    if (!active || paused || restoring || disposed) return;
    if (started) adapter.resume();
    else begin();
    flushMenuResume();
  }
  const module = {
    manifest,
    designSchema: emptyDesign,
    controls: [],
    async mount(host: HostApi): Promise<GameInstance<EmptyDesign, unknown>> {
      const restoreReaders = adapter.input.disableNativeReaders();
      const stopSettings = host.settings.onChange((settings) => {
        lastSettings = settings;
        if (initialized) adapter.settings?.(settings);
      });
      const stopViewport = host.viewport.onChange((viewport) => {
        lastViewport = viewport;
        if (initialized) adapter.viewport?.(viewport);
      });
      let cleaned = false;
      cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          stopSettings();
        } finally {
          try {
            stopViewport();
          } finally {
            restoreReaders();
          }
        }
      };
      return {
        pause() {
          paused = true;
          try {
            if (initialized) release();
          } finally {
            if (started) adapter.pause();
          }
        },
        resume() {
          paused = false;
          resumeEngine();
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          abort.abort();
          try {
            if (initialized) release();
          } finally {
            try {
              adapter.dispose();
            } finally {
              try {
                storage?.dispose();
              } finally {
                cleanup();
              }
            }
          }
        },
        applyDesign: () => 'live',
        canSaveNow: () => initialized && !!storage?.canCapture() && adapter.storage?.canCapture?.() !== false,
        serialize: () =>
          lastSave ?? { saveSchemaVersion: 1, data: initialized && adapter.state ? adapter.state() : null },
        ...(storage
          ? {
              async serializeAsync() {
                if (!initialized) return lastSave!;
                await adapter.storage?.beforeCapture?.();
                const snapshot = await storage.capture();
                lastSave = snapshot;
                return snapshot;
              },
              canRestoreNow: () => !started,
              async restoreAsync(snapshot: SaveData<unknown>) {
                if (started) throw new Error('Restart the imported game to restore this save');
                const next = structuredClone(snapshot);
                restoring = true;
                try {
                  await storage.restore(next);
                  lastSave = next;
                } finally {
                  restoring = false;
                  resumeEngine();
                }
              },
            }
          : {}),
        restore: () => {
          throw new Error('External snapshots are not supported by this adapter');
        },
        net: {
          spawn() {},
          despawn() {},
          snapshot: () => ({ tick: 0, state: null }),
          applySnapshot() {},
          hud: () => ({}),
        },
      };
    },
  };
  let runtime: Runtime<EmptyDesign, unknown>;
  try {
    lastSave = await storage?.empty();
    runtime = await boot(module, {
      hostOrigin: options.hostOrigin ?? (standalonePreview ? location.origin : undefined),
      build: options.build,
      headless: true,
      relayFaults: true,
    });
  } catch (error) {
    abort.abort();
    try {
      try {
        storage?.dispose();
      } finally {
        cleanup();
      }
    } catch {
      // Preserve the original boot failure.
    }
    throw error;
  }
  runtime.hooks.ready = false;
  if (adapter.input.gamepad && !standalonePreview && !runtime.host.capabilities.has('host.externalGamepadMappings')) {
    const error = new Error('The host does not support external gamepad mappings');
    const send = runtime.send as (type: string, payload: unknown) => void;
    send('error', { code: 'runtime_failed', message: error.message });
    runtime.dispose();
    throw error;
  }
  runtime.send('load.progress', { phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
  const canPause = runtime.host.capabilities.has('host.pause');
  const canResumeMenu = runtime.host.capabilities.has('host.menuResume');
  const input = createExternalInput(
    manifest,
    adapter.input,
    canPause && canResumeMenu ? () => runtime.host.requestPause?.() : undefined,
    () => runtime.localPlayerIndex,
    () => runtime.clock.paused || restoring,
  );
  release = input.release;
  let attachedCanvas: HTMLCanvasElement | undefined;
  const focusCanvas = () => attachedCanvas?.focus({ preventScroll: true });
  const attachCanvas = (canvas?: HTMLCanvasElement) => {
    if (disposed) return;
    const gameHasFocus =
      document.hasFocus() && (document.activeElement === document.body || document.activeElement === attachedCanvas);
    attachedCanvas?.removeEventListener('pointerdown', focusCanvas);
    attachedCanvas = canvas;
    runtime.attachInput({
      canvas,
      capturePointer: false,
      captureTouch: false,
      escapeAsAction: !canPause,
      maxLocalPlayers: MAX_PLAYERS,
      mapping: { keyboard: manifest.controlBindings ?? {}, touch: 'tap', gamepad: {}, pointerLock: false },
    });
    attachedCanvas?.addEventListener('pointerdown', focusCanvas);
    if (gameHasFocus) focusCanvas();
  };
  try {
    attachCanvas(options.canvas);
  } catch (error) {
    try {
      runtime.dispose();
    } catch {
      // Preserve the original setup failure.
    }
    throw error;
  }
  runtime.onRawHostInput(input.observeHost);
  runtime.onStep((_dt, frames) => {
    if (!initialized || restoring) return;
    input.step();
    for (const frame of frames) input.accept(frame);
  });
  let escapeHeld = false;
  const heldPauseKeys = new Set<string>();
  const onKey = (event: KeyboardEvent) => {
    const bindings = lastSettings?.keyboardBindings ?? manifest.controlBindings ?? {};
    if (event.type === 'keyup') {
      if (heldPauseKeys.delete(event.code)) input.observeKeyboard(heldPauseKeys.size > 0, false);
    } else if (
      event.code !== 'Escape' &&
      adapter.input.pauseAction &&
      bindings[event.code] === adapter.input.pauseAction &&
      event.target === attachedCanvas &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      heldPauseKeys.add(event.code);
      input.observeKeyboard(true, event.repeat);
    }
    if (!canPause || event.code !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown') {
      if (!escapeHeld && !event.repeat) runtime.host.requestPause?.();
      escapeHeld = true;
    } else escapeHeld = false;
  };
  const onBlur = () => {
    escapeHeld = false;
    heldPauseKeys.clear();
    input.observeKeyboard(false, false);
  };
  let menuResumePending = false;
  flushMenuResume = () => {
    if (!menuResumePending || !initialized || paused || restoring) return;
    menuResumePending = false;
    input.menuResume();
  };
  const onMenuResume = () => {
    menuResumePending = true;
    flushMenuResume();
  };
  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) runtime.dispose();
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('gm-menu-resume', onMenuResume);
  window.addEventListener('pagehide', onPageHide);
  let last: number | undefined;
  let frame = 0;
  const tick = (now: number) => {
    if (disposed) return;
    try {
      runtime.clock.advance(last === undefined ? 0 : Math.min(50, Math.max(0, now - last)));
      last = now;
      frame = requestAnimationFrame(tick);
    } catch (error) {
      reportFailure(error);
    }
  };
  if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(tick);
  const previousCleanup = cleanup;
  cleanup = () => {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('gm-menu-resume', onMenuResume);
    window.removeEventListener('pagehide', onPageHide);
    attachedCanvas?.removeEventListener('pointerdown', focusCanvas);
    previousCleanup();
  };
  let frameObserved = false;
  let firstFrameSignaled = false;
  const announceFirstFrame = () => {
    if (!frameObserved || !initialized || firstFrameSignaled || disposed) return;
    firstFrameSignaled = true;
    runtime.hooks.ready = true;
    window.dispatchEvent(new Event('gm-frame-ready'));
    runtime.send('load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: 0 });
    const entries =
      typeof performance.getEntriesByType === 'function'
        ? (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        : [];
    runtime.send('load.done', loadReport(performance.now() - startedAt, entries));
  };
  const reportFailure = (error: unknown) => {
    if (!disposed) {
      const send = runtime.send as (type: string, payload: unknown) => void;
      send('error', { code: 'runtime_failed', message: String(error).slice(0, 500) });
      try {
        runtime.dispose();
      } catch {
        // Preserve the startup failure; disposal still attempts every cleanup.
      }
    }
  };
  const finishStart = () => {
    if (disposed) return;
    try {
      if (lastSettings) adapter.settings?.(lastSettings);
      if (lastViewport) adapter.viewport?.(lastViewport);
      initialized = true;
      flushMenuResume();
      announceFirstFrame();
    } catch (error) {
      reportFailure(error);
    }
  };
  begin = () => {
    if (started || disposed || paused || restoring) return;
    started = true;
    const context: ExternalGameContext = {
      host: runtime.host,
      signal: abort.signal,
      attachCanvas,
      isPaused: () => paused || restoring,
      ...(storage ? { storage } : {}),
      firstFrame() {
        frameObserved = true;
        announceFirstFrame();
      },
      renderedFrame() {
        if (disposed || !frameObserved || runtime.clock.paused || restoring) return;
        try {
          runtime.render();
        } catch (error) {
          reportFailure(error);
        }
      },
      progress(value) {
        if (!disposed && !firstFrameSignaled) runtime.send('load.progress', value);
      },
    };
    try {
      const starting = adapter.start(context);
      if (starting) void starting.then(finishStart, reportFailure);
      else finishStart();
    } catch (error) {
      reportFailure(error);
    }
  };
  active = true;
  begin();
  return runtime;
}
