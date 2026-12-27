import { configureHostCapabilities } from './boot-capabilities.js';
import { missingWasmRequirement } from '@ogm/contracts/browser';
import { SDK_PROTOCOL, hostToGameSchema, type Envelope, type HostToGame } from '@ogm/contracts/bridge';
import type { GameModule, PlayerSettings, Viewport } from '@ogm/contracts/game';
import type { ActionFrame } from '@ogm/contracts/input';
import { openGameBridge } from '@ogm/iframe-bridge';
import { readOfflineFrameIdentity } from '@ogm/iframe-bridge/offline';

import { createArenaSession } from './arena-session.js';
import { declaresEditorAction } from './editor-declarations.js';
import { captureGameSave } from './capture-game-save.js';
import { designAtControlPaths } from './control-paths.js';
import { createNativeSaveOperations, savePrivacy, type SaveFlushOptions } from './native-save-operations.js';
import { EventRing } from './events.js';
import { installFaultRelay } from './faults.js';
import { linkedHd2d, watchHd2d } from './hd2d-link.js';
import { createLiveEditSession } from './live-edit.js';
import { shouldQueueLiveEdit } from './live-edit-queue.js';
import { SdkHostApi } from './host-api.js';
import { createBootSender } from './boot-sender.js';
import { createLooks } from '../looks/index.js';
import { looksKinds, takeLooks } from '../looks/design.js';
import { loadEditorScene, sceneSupport } from './scene-load.js';
import { createEditorPointing, editorSupport } from './editor-pointing.js';
import { restoreGameSave } from './restore-game-save.js';
import { readyManifest } from './ready-manifest.js';
import { RuntimeImpl, resolveBuildKind, type BuildKind, type Runtime } from './runtime.js';
import { SeededRng } from './rng.js';
import { GM_PAUSED_FLAG, GM_PAUSE_EVENT } from '../audio/unlock.js';
import { deliverMenuFrame, setMenuControlInputs } from '../menu/host-frames.js';
import { createNetController } from '../net/index.js';
import { createSaveMachine, type SaveMachine } from '../saves/machine.js';
import {
  captureSaveThumbnail,
  createSaveThumbnailCache,
  snapshotReportFrame,
  thumbnailFromFrame,
} from '../saves/thumbnail.js';
import { createReportFrameRing, REPORT_STILL_MAX_MS } from '../saves/report-frame-ring.js';
import { createReportViewHold, encodeReportFrame } from '../saves/report-frame-encoding.js';
import { onDrawnFrame } from '../three/drawn-frame.js';
import { installQa } from './qa.js';
import { startScenario } from './scenarios.js';
import { dispatchTest } from '../test/dispatch.js';
import { SdkHooks } from '../test/hooks.js';

declare const __GM_BUILD__: BuildKind | undefined;

export interface BootOptions extends SaveFlushOptions {
  hostOrigin?: string;
  build?: BuildKind;
  headless?: boolean;
  /** Retain fault reporting when the game owns its render loop. */
  relayFaults?: boolean;
  /** @internal Supply diagnostic text state independently of the durable save; null means unavailable. */
  testTextState?: () => unknown;
}

function canonicalOrigin(origin: string): string {
  return new URL(origin).origin;
}

function originFromDocument(): string {
  if (!document.referrer) throw new Error('boot requires hostOrigin when document.referrer is empty');
  return canonicalOrigin(document.referrer);
}

/** Tells the game's audio that the host paused or resumed play, so it stays quiet until the player resumes. */
function announcePause(paused: boolean): void {
  if (typeof window === 'undefined') return;
  Reflect.set(window, GM_PAUSED_FLAG, paused);
  window.dispatchEvent(new CustomEvent(GM_PAUSE_EVENT, { detail: { paused } }));
}

function markNow(): number {
  return performance.now();
}

function runtimeRng(): SeededRng {
  const raw = typeof location === 'undefined' ? '' : (new URLSearchParams(location.search).get('seed') ?? '');
  const seed = /^\d{1,10}$/u.test(raw) && Number(raw) <= 0xffff_ffff ? Number(raw) : 1;
  return new SeededRng(seed);
}

export async function boot<D, S>(module: GameModule<D, S>, options: BootOptions = {}): Promise<Runtime<D, S>> {
  const configuredHostOrigin = options.hostOrigin ?? module.manifest.hostOrigin;
  const offline = readOfflineFrameIdentity();
  setMenuControlInputs(module.manifest.inputs);
  const hostOrigin =
    offline?.hostOrigin ?? (configuredHostOrigin ? canonicalOrigin(configuredHostOrigin) : originFromDocument());
  const marks: [string, number][] = [['start', markNow()]];
  const queued: HostToGame[] = [];
  const events = new EventRing();
  const runtimeState: { current?: RuntimeImpl<D, S>; host?: SdkHostApi } = {};
  const saveMachineState: { current?: SaveMachine<S> } = {};
  const nativeSaves = createNativeSaveOperations(options);
  const serializeNative = nativeSaves.run;
  let flushSuspend: SaveMachine<S>['suspend'] | undefined;
  let awaitingStartupSave = false;
  let captureCache: { pause(): void; resume(): void } | undefined;
  let reportCache: ReturnType<typeof createReportFrameRing> | undefined;
  let reportCapturesPending = 0;
  let reportViewHold: (() => () => void) | undefined;
  let reportInputHeld = false;
  let roomAttached = false;
  let roomDisconnecting = false;
  const deferredRoomMessages: HostToGame[] = [];
  let lastSaveRestoreAt: number | undefined;
  let saveRestoreTick: number | undefined;
  const invalidateSaveThumbnail = () => {
    lastSaveRestoreAt = performance.now();
    saveRestoreTick = runtimeState.current?.clock.tick;
  };
  let reportScreenshot: ((after?: number) => string | undefined) | undefined;
  let eventCursor = 0;
  let lifecyclePaused = false;
  let menuResumePending = false;
  const deliverMenuResume = () => {
    if (!menuResumePending || typeof window === 'undefined') return;
    menuResumePending = false;
    window.dispatchEvent(new Event('gm-menu-resume'));
  };
  let networkPaused = false;
  let networkProbing = false;
  const deferredRecoveries: Array<Extract<HostToGame, { t: 'net.recovery' }>['payload']> = [];
  let cancelPausePreparation: (() => void) | undefined;
  let networkResumeTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveHello!: (hello: Extract<HostToGame, { t: 'hello' }>) => void;
  let rejectHello!: (error: unknown) => void;
  let helloSettled = false;
  const helloPromise = new Promise<Extract<HostToGame, { t: 'hello' }>>((resolve, reject) => {
    resolveHello = resolve;
    rejectHello = reject;
  });

  const { send, sendEnvelope } = createBootSender(() => bridge);

  const sceneHost: { current?: SdkHostApi } = {};
  const handleIncoming = (raw: Envelope<string, unknown>) => {
    const parsed = hostToGameSchema.safeParse(raw);
    if (!parsed.success) return;
    const envelope = parsed.data;
    if (envelope.t === 'scenes.result' && sceneHost.current) {
      sceneHost.current.receiveScenes(envelope.payload);
      return;
    }
    if (envelope.t === 'hello' && !helloSettled) {
      helloSettled = true;
      resolveHello(envelope);
      return;
    }
    // A game can choose its player name during mount, before it has a runtime or sends ready.
    if (envelope.t === 'host.textEntry.result') {
      runtimeState.host?.closeTextEntry(envelope.replyTo, envelope.payload.value);
      return;
    }
    if (runtimeState.current) dispatchRuntime(envelope);
    // Mounting may outlast the suspend deadline. Preserve the stored slot until a runtime can save.
    else if (envelope.t === 'lifecycle.suspend') send('lifecycle.suspend.ack', {}, envelope.id);
    else queued.push(envelope);
  };

  const bridge = openGameBridge({
    hostOrigin,
    allowLargeScene: true,
    ...(offline ? { offlineNonce: offline.nonce } : {}),
    validate: (raw) => {
      const parsed = hostToGameSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage: handleIncoming,
    helloPayload: { protocol: SDK_PROTOCOL, manifest: module.manifest },
  });
  void bridge.ready.catch((error) => {
    if (!helloSettled) {
      helloSettled = true;
      rejectHello(error);
    }
  });

  const hello = await helloPromise;
  if (hello.payload.protocol !== SDK_PROTOCOL) {
    send('error', { code: 'protocol_mismatch', message: `expected protocol ${SDK_PROTOCOL}` });
    bridge.close();
    throw new Error(`unsupported host protocol ${hello.payload.protocol}`);
  }

  const isMini = hello.payload.tier === 'mini';
  const { canCaptureFrames, saveForHost } = savePrivacy(hello.payload.capabilities, isMini);

  const build = resolveBuildKind(options.build);
  const replayEnabled = new URLSearchParams(location.search).get('replay') === '1';
  const replayMode = replayEnabled && new URLSearchParams(location.search).get('replayMode') === '1';
  if (build === 'published' && new URLSearchParams(location.search).get('build') === 'test' && !replayEnabled) {
    send('error', { code: 'published_test_mode', message: 'published build cannot enable test mode' });
    bridge.close();
    throw new Error('published build cannot enable test mode');
  }

  if (module.manifest.wasmRuntime) {
    const missing = isMini ? 'WebAssembly' : missingWasmRequirement(module.manifest.wasmRuntime);
    if (missing) {
      const message = `Required browser feature is unavailable: ${missing}`;
      try {
        send('error', { code: 'runtime-unsupported', message });
      } finally {
        bridge.close();
      }
      throw new Error(message);
    }
  }

  const stopFaults =
    typeof window !== 'undefined' && (!options.headless || options.relayFaults)
      ? installFaultRelay(window, (fault) => send('fault', fault))
      : () => undefined;
  const rng = runtimeRng();
  const refreshLocalInputHold = (): void => {
    if (runtimeState.current) syncLocalInputHold(runtimeState.current);
  };
  const host = new SdkHostApi(
    send,
    (kind, payload) => events.push(++eventCursor, kind, payload),
    rng,
    refreshLocalInputHold,
  );
  runtimeState.host = host;
  sceneHost.current = host;
  const designState: { current?: D } = {};
  let colourRev: number | undefined;
  const syncLocalInputHold = (runtime: RuntimeImpl<D, S>) => {
    const holdAllPlayers = arena.inputHeld || host.textEntryActive || runtime.clock.isEditHeld;
    runtime.setLocalInputHeld(reportInputHeld || holdAllPlayers, holdAllPlayers);
  };
  const arena = createArenaSession<D, S>({
    getManifest: () => module.manifest,
    send,
    getDesign: () => designState.current as D,
    syncInputHold: syncLocalInputHold,
    pauseForRecovery: (active) => {
      const needsResume = !active.clock.isBasePaused || lifecyclePaused || networkPaused;
      announcePause(true);
      if (!active.clock.isBasePaused) {
        captureCache?.pause();
        active.clock.pause();
        try {
          active.instance.pause();
        } catch {
          // The fixed clock is paused even if the game's pause hook fails.
        }
      }
      return needsResume;
    },
    resumeAfterRecovery: (active, needsResume) => {
      if (lifecyclePaused || networkPaused) {
        active.clock.pause();
        return;
      }
      if (needsResume && !replayMode) {
        active.instance.resume();
        active.clock.resume();
        captureCache?.resume();
      }
      announcePause(false);
      if (!cancelPausePreparation) deliverMenuResume();
    },
    onRestored: invalidateSaveThumbnail,
  });
  const pointing = createEditorPointing(send);
  const liveEdit = createLiveEditSession({
    manifest: module.manifest,
    current: () => runtimeState.current,
    roomAttached: () => roomAttached,
    syncInputHold: syncLocalInputHold,
    arena,
    send,
  });
  try {
    configureHostCapabilities(host, hello.payload.capabilities, replayMode, module.manifest.inputs, options.headless);
    const initialDesign = module.designSchema.parse({});
    designState.current = structuredClone(initialDesign);
    const scenario = startScenario(module, typeof location === 'undefined' ? '' : location.search);
    /* Capture tools (gm sim, gm run --scenario) read which scenario actually started: null means none did. */
    if (typeof window !== 'undefined')
      (window as unknown as { __gmScenario?: string | null }).__gmScenario = scenario?.name ?? null;
    const instance = await module.mount(host, initialDesign, scenario?.save);
    const runtime = new RuntimeImpl(
      instance,
      host,
      build,
      hello.payload.mode === 'edit' ? 'edit' : 'play',
      events,
      () => bridge.close(),
      undefined,
      rng,
      createLooks(looksKinds(module.controls)),
    );
    if (replayMode) runtime.clock.pause();
    runtime.attachSender(send);
    if (replayEnabled && !replayMode)
      runtime.addCleanup(
        runtime.onHostInputConsumed((frames, tick, applied) => {
          for (const frame of frames) send('replay.input', { tick, frame: { ...frame, tick }, applied });
        }),
      );
    runtime.addCleanup(stopFaults);
    runtime.addCleanup(() => host.dispose());
    runtime.addCleanup(installQa(instance));
    runtime.setLocalPlayerIndex(hello.payload.playerIndex);
    runtimeState.current = runtime;
    runtime.addCleanup(() => {
      if (runtimeState.current === runtime) delete runtimeState.current;
    });
    if (host.textEntryActive) refreshLocalInputHold();
    runtime.addCleanup(() => {
      awaitingStartupSave = false;
      cancelPausePreparation?.();
      if (networkResumeTimer !== undefined) clearTimeout(networkResumeTimer);
    });
    runtime.installNet(
      createNetController({
        manifest: module.manifest,
        hooks: instance.net,
        localPlayerIndex: hello.payload.playerIndex,
        send: (type, payload) => send(type, payload),
        acceptInput: (frame) => runtime.acceptHostFrame(frame),
        syncPlayers: (players) => runtime.setPlayers(players),
        setLocalPlayerIndex: (playerIndex) => runtime.setLocalPlayerIndex(playerIndex),
        recordEvent: (kind, payload) => events.push(++eventCursor, kind, payload),
        // Network timestamps are Unix-based; simulation time remains on the fixed clock.
        now: () => performance.timeOrigin + performance.now(),
        pauseClock: () => runtime.clock.pause(),
        resumeClock: () => {
          if (!lifecyclePaused && !networkPaused && !arena.needsRecovery) runtime.clock.resume();
        },
        resetClock: (tick) => runtime.clock.reset(tick),
      }),
    );
    const hooks = new SdkHooks(runtime, module.manifest, marks, options.testTextState);
    runtime.attachHooks(hooks);
    host.test.register(hooks);
    const onFrame = (callback: () => void) => {
      const sampleFrame = () => {
        // An animation frame can run before a fixed step has drawn the restored state.
        if (saveRestoreTick !== undefined) {
          if (arena.active || runtime.clock.paused || runtime.clock.tick === saveRestoreTick) return;
          saveRestoreTick = undefined;
        }
        callback();
      };
      return onDrawnFrame(runtime, sampleFrame);
    };
    // Only manual save slots show a thumbnail; other games must not pay for one every second.
    const thumbnails =
      canCaptureFrames && !scenario && module.manifest.saves && module.manifest.manualSaveSlots
        ? createSaveThumbnailCache({ onFrame })
        : undefined;
    if (canCaptureFrames) {
      const reports = createReportFrameRing({
        onFrame,
        snapshot: snapshotReportFrame,
      });
      reportCache = reports;
      captureCache = {
        pause: () => {
          thumbnails?.pause();
          reports.pause();
        },
        resume: () => {
          thumbnails?.resume();
          if (reportCapturesPending === 0) reports.resume();
        },
      };
      reportScreenshot = (after) => {
        // A save only uses frames after the restored game has rendered.
        if (after !== undefined && saveRestoreTick !== undefined) return undefined;
        try {
          const cached = thumbnails?.current(after);
          if (cached) return cached;
          const frame = reports.atOffset(0);
          if (frame && (after === undefined || frame.at > after)) return thumbnailFromFrame(frame.image);
          // A save can arrive before the first asynchronous frame sample. Use the same masked game capture.
          return captureSaveThumbnail();
        } catch {
          return undefined;
        }
      };
      if (thumbnails) runtime.addCleanup(() => thumbnails.dispose());
      runtime.addCleanup(() => reports.dispose());
    }
    const savesEnabled = !scenario && module.manifest.saves;
    const saveMachine = createSaveMachine({
      instance: {
        serialize: () => instance.serialize(),
        get serializeAsync() {
          return instance.serializeAsync ? () => serializeNative(() => instance.serializeAsync!()) : undefined;
        },
        canSaveNow: () => instance.canSaveNow?.() !== false,
      },
      send: savesEnabled ? (type, save) => sendEnvelope(type, saveForHost(save)).delivery : () => undefined,
      onSaveWritten: savesEnabled ? (save) => instance.onSaveWritten?.(save) : undefined,
      captureThumbnail: thumbnails ? () => reportScreenshot?.(lastSaveRestoreAt) : undefined,
      isSuspended: () => arena.active,
      onError: () => send('error', { code: 'save_unavailable', message: 'Save failed' }),
    });
    saveMachineState.current = saveMachine;
    if (savesEnabled) flushSuspend = nativeSaves.registerFlush(saveMachine.suspend);
    runtime.addCleanup(() => saveMachine.dispose());
    runtime.onStep(() => saveMachine.markDirty());
    host.setSaveHandler(() => {
      if (awaitingStartupSave) return;
      saveMachine.markDirty();
      saveMachine.checkpoint();
    });

    // Hold before announcing readiness, so no simulation step can race an initial restore.
    if (hello.payload.startupHold) {
      awaitingStartupSave = true;
      lifecyclePaused = true;
      announcePause(true);
      captureCache?.pause();
      runtime.clock.pause();
      instance.pause();
    }

    // Inline literal check: a bundler that defines __GM_BUILD__ as 'published' drops the adapter chunk.
    if (!(typeof __GM_BUILD__ !== 'undefined' && __GM_BUILD__ === 'published') && build !== 'published') {
      const { installGlobals } = await import('../test/globals.js');
      runtime.addCleanup(installGlobals(hooks, build));
    }

    let frameSignaled = false;
    const frameReady = () => {
      if (frameSignaled) return;
      frameSignaled = true;
      send('load.frame', {});
    };
    if (typeof window !== 'undefined') {
      const observedFrame = () => {
        if (hooks.ready) frameReady();
      };
      window.addEventListener('gm-frame-ready', frameReady, { once: true });
      window.addEventListener('ogm-observed-frame', observedFrame);
      runtime.addCleanup(() => {
        window.removeEventListener('gm-frame-ready', frameReady);
        window.removeEventListener('ogm-observed-frame', observedFrame);
      });
    }
    marks.push(['frame0', markNow()]);
    hooks.ready = true;
    send('ready', {
      protocol: SDK_PROTOCOL,
      manifest: readyManifest(module, instance, scenario !== undefined),
      marks,
      firstFrameSignal: true,
      ...(!isMini ? { reportCaptureAsync: canCaptureFrames, reportStillMaxMs: REPORT_STILL_MAX_MS } : {}),
      manualAutoSave: true,
      ...sceneSupport(instance),
      ...editorSupport(instance),
      ...(hello.payload.startupHold ? { startupHold: true } : {}),
    });
    // A game may draw during mount. Check only after its startup continuation can mark itself unready.
    if (!options.headless && typeof requestAnimationFrame === 'function') {
      const paintFrame = requestAnimationFrame(() => {
        if (hooks.ready && Reflect.get(window, '__ogmObservedFrame') === true) frameReady();
      });
      runtime.addCleanup(() => cancelAnimationFrame(paintFrame));
    }
    /* The editor's HD-2D tool reads what the scene renders. A slider drag changes it many times a frame: one report each. */
    let hd2dReport = false;
    const reportHd2d = () => {
      if (hd2dReport) return;
      hd2dReport = true;
      queueMicrotask(() => {
        hd2dReport = false;
        if (runtimeState.current === runtime) send('hd2d.scene', linkedHd2d()?.state() ?? { doc: null });
      });
    };
    runtime.addCleanup(watchHd2d(reportHd2d));
    if (linkedHd2d()) reportHd2d();
    for (const envelope of queued.splice(0)) dispatchRuntime(envelope);
    const trailerCapture =
      build === 'test' &&
      typeof window !== 'undefined' &&
      Boolean((window as Window & { __gmTrailerAudio?: unknown }).__gmTrailerAudio);
    if (!options.headless && !trailerCapture) runtime.startLiveLoop();
    return runtime;
  } catch (error) {
    stopFaults();
    try {
      send('error', { code: 'boot_failed', message: String(error) });
    } catch {
      // The bridge may be the failing dependency; preserve the boot error.
    }
    try {
      if (runtimeState.current) runtimeState.current.dispose();
      else {
        host.dispose();
        bridge.close();
      }
    } catch {
      // Teardown is best-effort on a failed boot; preserve the boot error.
    }
    throw error;
  }

  function rejectDeferredRoomRequest(active: RuntimeImpl<D, S>, envelope: HostToGame): void {
    if (envelope.t !== 'net.room.result') return;
    const { requestId, ok } = envelope.payload;
    active.handleNet(
      envelope.t,
      ok ? { requestId, ok: false, error: 'Room disconnected before arena recovery' } : envelope.payload,
    );
  }

  function dispatchRuntime(envelope: HostToGame, ordered = false): void | Promise<void> {
    const active = runtimeState.current;
    if (!active) return;
    if (!ordered && shouldQueueLiveEdit(envelope.t, roomAttached)) {
      liveEdit.enqueue(() => dispatchRuntime(envelope, true));
      return;
    }
    if (roomDisconnecting && envelope.t.startsWith('net.') && envelope.t !== 'net.room.detached')
      return rejectDeferredRoomRequest(active, envelope);
    if (deferredRoomMessages.length && envelope.t.startsWith('net.') && envelope.t !== 'net.room.detached') {
      // Room state must not be applied to a game whose pre-arena snapshot has not been restored yet.
      if (deferredRoomMessages.length === 128) {
        roomDisconnecting = true;
        for (const pending of deferredRoomMessages.splice(0)) rejectDeferredRoomRequest(active, pending);
        rejectDeferredRoomRequest(active, envelope);
        send('net.room.leave', { requestId: 'arena-recovery-disconnect' });
      } else {
        deferredRoomMessages.push(envelope);
      }
      return;
    }
    if (envelope.t.startsWith('test.')) {
      const replayHook =
        replayEnabled &&
        (envelope.t === 'test.renderGameToText' ||
          (replayMode &&
            ['test.advanceTime', 'test.renderAt', 'test.restore', 'test.setSeed', 'test.seed', 'test.inject'].includes(
              envelope.t,
            )));
      if (build === 'published' && !replayHook) {
        send('test.result', { ok: false, error: 'published builds refuse test requests' }, envelope.id);
        return;
      }
      if (dispatchTest(envelope, host.registeredHooks() ?? active.hooks, send)) return;
    }
    try {
      switch (envelope.t) {
        case 'hello':
          return;
        case 'capture.still': {
          reportCache?.pause();
          reportCapturesPending += 1;
          void (async () => {
            await reportCache?.settled();
            const current = reportCache?.atOffset(0)?.image;
            if (!reportViewHold && current)
              reportViewHold = createReportViewHold(
                current,
                () => {
                  reportInputHeld = true;
                  try {
                    syncLocalInputHold(active);
                  } catch (error) {
                    reportInputHeld = false;
                    throw error;
                  }
                },
                () => {
                  reportInputHeld = false;
                  syncLocalInputHold(active);
                },
              );
            const capture = reportCache?.atOffset(envelope.payload.offsetMs);
            const result = capture
              ? await encodeReportFrame(capture.image, () => {
                  if (!reportViewHold) throw new Error('incident view unavailable');
                  return reportViewHold();
                })
              : undefined;
            send('capture.frame', result && capture ? { ...result, capturedAt: capture.at } : {}, envelope.id);
          })()
            .catch(() => {
              /* A closed bridge cannot receive a late capture. */
            })
            .finally(() => {
              reportCapturesPending -= 1;
              if (reportCapturesPending === 0) {
                reportViewHold = undefined;
                if (!lifecyclePaused && !networkPaused && !arena.needsRecovery) reportCache?.resume();
              }
            });
          return;
        }
        case 'navigation.back':
          host.dispatchBack();
          return;
        case 'run.options.closed':
          host.closeRunOptions(envelope.payload.play);
          return;
        case 'navigation.menuResume':
          if (host.textEntryActive) return;
          menuResumePending = true;
          if (!lifecyclePaused && !networkPaused && !arena.needsRecovery && !cancelPausePreparation)
            deliverMenuResume();
          return;
        case 'lifecycle.pause':
          if (lifecyclePaused) return;
          lifecyclePaused = true;
          if (arena.needsRecovery) return;
          announcePause(true);
          if (networkPaused || cancelPausePreparation) return;
          captureCache?.pause();
          saveMachineState.current?.pause();
          active.discardPendingInput();
          active.clock.pause();
          active.instance.pause();
          events.push(++eventCursor, 'pause');
          return;
        case 'lifecycle.suspend': {
          const acknowledge = () => send('lifecycle.suspend.ack', {}, envelope.id);
          if (envelope.payload.closing && !awaitingStartupSave) options.onClosingCapture?.();
          if (awaitingStartupSave || !flushSuspend) acknowledge();
          else flushSuspend(acknowledge);
          return;
        }
        case 'lifecycle.resume':
          if (options.isClosing?.()) return;
          awaitingStartupSave = false;
          if (lifecyclePaused && !arena.needsRecovery) announcePause(false);
          lifecyclePaused = false;
          if (networkPaused || arena.needsRecovery) return;
          captureCache?.resume();
          active.discardPendingInput();
          active.instance.resume();
          active.clock.resume();
          if (!cancelPausePreparation) deliverMenuResume();
          for (const recovery of deferredRecoveries.splice(0)) active.handleNet('net.recovery', recovery);
          events.push(++eventCursor, 'resume');
          return;
        case 'lifecycle.dispose':
          return options.onLifecycleDispose ? options.onLifecycleDispose(() => active.dispose()) : active.dispose();
        case 'mode.set':
          active.setMode(envelope.payload.mode);
          liveEdit.syncArenaHold(active);
          return;
        case 'mode:edit':
        case 'mode:play':
          return liveEdit.changeMode(active, envelope);
        case 'scene.apply':
          return liveEdit.applyScene(active, envelope);
        case 'design.apply': {
          const { stored, looks, only } = takeLooks(module.controls, envelope.payload);
          const { doc, patches } = designAtControlPaths(module, stored);
          const design = module.designSchema.safeParse(doc);
          if (!design.success)
            return void send('error', { code: 'apply_failed', message: design.error.message }, envelope.id);
          /* A colour is no change to the game: it must not end a run. The editor sends it again, saved, without patches. */
          const { rev } = envelope.payload;
          const confirms = colourRev !== undefined && rev > colourRev && envelope.payload.patches.length === 0;
          colourRev = only ? rev : undefined;
          if ((only || confirms) && JSON.stringify(design.data) === JSON.stringify(designState.current)) {
            active.looks.set(looks);
            return void send('design.applied', { rev, result: 'live' }, envelope.id);
          }
          const before = active.instance.serialize();
          const nextDesign = structuredClone(design.data);
          try {
            const result = active.instance.applyDesign(nextDesign, patches);
            designState.current = structuredClone(design.data);
            arena.recordDesign(patches);
            active.looks.set(looks);
            send('design.applied', { rev: envelope.payload.rev, result }, envelope.id);
          } catch (error) {
            try {
              if ('current' in designState) active.instance.applyDesign(structuredClone(designState.current as D), []);
            } catch {
              // The original apply failure remains the useful host-facing error.
            }
            try {
              active.instance.restore(before);
            } catch {
              // Preserve the original apply failure when game rollback also fails.
            }
            send('error', { code: 'apply_failed', message: String(error) }, envelope.id);
          }
          return;
        }
        case 'editor.action': {
          const declared = declaresEditorAction(module.manifest, envelope.payload.id);
          if (active.mode !== 'edit' || !declared || !active.instance.editorAction) {
            send('error', { code: 'unsupported', message: 'editor action is unavailable' }, envelope.id);
            return;
          }
          try {
            active.instance.editorAction(envelope.payload.id);
          } catch (error) {
            send('error', { code: 'editor_action_failed', message: String(error) }, envelope.id);
          }
          return;
        }
        case 'editor.arena': {
          const { phase, operationId } = envelope.payload;
          // Arena rollback is synchronous and must be isolated from native save work.
          if (nativeSaves.pending > 0 && (phase === 'edit' || phase === 'play')) {
            send(
              'error',
              {
                code: `editor_arena_${phase}_failed`,
                message: 'Wait for the save operation to finish before opening the arena',
                ...(operationId === undefined ? {} : { operationId }),
              },
              envelope.id,
            );
            return;
          }
          const restored = arena.apply(active, envelope, roomAttached);
          liveEdit.syncArenaHold(active);
          if (restored) {
            for (const pending of deferredRoomMessages.splice(0)) dispatchRuntime(pending);
          }
          return;
        }
        case 'editor.select':
          if (active.instance.setSelection) active.instance.setSelection(envelope.payload.ids);
          else send('error', { code: 'unsupported', message: 'selection is not supported' }, envelope.id);
          return;
        case 'editor.scene.load':
          return loadEditorScene(active, envelope, send);
        case 'editor.camera':
          if (active.instance.setCamera) active.instance.setCamera(envelope.payload.mode, envelope.payload.target);
          else send('error', { code: 'unsupported', message: 'camera modes are not supported' }, envelope.id);
          return;
        case 'hd2d.apply': {
          const link = linkedHd2d();
          if (!link) {
            send('error', { code: 'unsupported', message: 'this scene has no HD-2D' }, envelope.id);
            return;
          }
          try {
            link.apply(envelope.payload.doc, envelope.payload.weather);
          } catch (error) {
            /* The scene keeps the document it had: an editor slip, not a broken game. */
            send('error', { code: 'hd2d_rejected', message: String(error) }, envelope.id);
          }
          return;
        }
        case 'editor.pick':
          send(
            'editor.picked',
            { targets: active.instance.pick?.(envelope.payload.x, envelope.payload.y) ?? [] },
            envelope.id,
          );
          return;
        case 'editor.validatePlacement':
          send(
            'editor.placement',
            active.instance.validatePlacement?.(envelope.payload.prefab, envelope.payload.pose) ?? {
              ok: false,
              reason: 'placement is not supported',
            },
            envelope.id,
          );
          return;
        case 'editor.project':
        case 'editor.hold':
        case 'editor.track':
          return pointing(active, envelope);
        case 'input.frame': {
          const frame = envelope.payload as ActionFrame;
          const local = frame.source !== 'network';
          const heldForEditor =
            local && (arena.inputHeld || (reportInputHeld && frame.playerIndex === active.localPlayerIndex));
          // Paused means the host's own dialog has the controls: game menus only note what is held.
          if (!heldForEditor || host.textEntryActive)
            deliverMenuFrame(frame, !active.clock.paused && !host.textEntryActive);
          // A menu action can open text entry synchronously while handling this very frame.
          const held = heldForEditor || (local && host.textEntryActive);
          if (replayEnabled && !replayMode && (held || active.clock.paused))
            send('replay.input', {
              tick: active.clock.tick,
              frame: { ...frame, tick: active.clock.tick },
              applied: false,
            });
          if (!held) active.acceptHostFrame(frame);
          return;
        }
        case 'viewport':
          host.updateViewport(envelope.payload as Viewport);
          return;
        case 'settings':
          host.updateSettings(envelope.payload as PlayerSettings);
          return;
        case 'report.capture':
          send('report.captured', { screenshot: reportScreenshot?.() }, envelope.id);
          return;
        case 'save.capture':
          captureGameSave({
            envelope,
            onClosing: options.onClosingCapture,
            instance: active.instance,
            arenaActive: arena.active,
            nativeWorkPending: nativeSaves.pending > 0,
            serializeNative,
            saveForHost,
            screenshot: () => reportScreenshot?.(lastSaveRestoreAt),
            autoSaveMachine: () =>
              envelope.payload.forAutoSave &&
              active.mode === 'play' &&
              module.manifest.saves &&
              module.manifest.manualSaveSlots
                ? saveMachineState.current
                : undefined,
            send,
          });
          return;
        case 'save.restore':
          restoreGameSave({
            envelope,
            instance: active.instance,
            arenaActive: arena.active,
            machine: saveMachineState.current,
            nativeWorkPending: nativeSaves.pending > 0,
            serializeNative,
            send,
            saveForHost,
            finished: (save) => {
              invalidateSaveThumbnail();
              if (!awaitingStartupSave) return;
              awaitingStartupSave = false;
              active.instance.onStartupRestored?.(save);
            },
          });
          return;
        case 'net.room.detached': {
          const attachmentDeferred = roomDisconnecting || deferredRoomMessages.length > 0;
          roomAttached = false;
          roomDisconnecting = false;
          for (const pending of deferredRoomMessages.splice(0)) rejectDeferredRoomRequest(active, pending);
          const wasNetworkPaused = networkPaused || cancelPausePreparation !== undefined;
          networkPaused = false;
          networkProbing = false;
          cancelPausePreparation?.();
          cancelPausePreparation = undefined;
          if (networkResumeTimer !== undefined) clearTimeout(networkResumeTimer);
          networkResumeTimer = undefined;
          deferredRecoveries.length = 0;
          if (!attachmentDeferred) active.handleNet(envelope.t, envelope.payload);
          if (wasNetworkPaused && !lifecyclePaused && !arena.needsRecovery) {
            captureCache?.resume();
            active.discardPendingInput();
            active.instance.resume();
            active.clock.resume();
          }
          return;
        }
        case 'net.players':
        case 'net.room.result':
        case 'net.role':
        case 'net.input':
        case 'net.snapshot':
        case 'net.event':
        case 'net.mode':
        case 'net.seats':
        case 'net.primary':
        case 'net.start':
        case 'net.start.cancel':
        case 'net.epoch.end':
        case 'net.clock':
        case 'net.state':
        case 'net.inputs':
        case 'net.checksum':
        case 'net.timing':
        case 'net.recovery.request':
        case 'net.seat':
        case 'net.transport':
          /* Netcode v2 inbound: routing stays N3's, and the SDK consumes the names a per-seat match needs. */
          if (['net.players', 'net.role', 'net.seats', 'net.mode', 'net.start'].includes(envelope.t)) {
            if (liveEdit.rejectRoomAttach()) return;
            roomAttached = true;
            if (arena.active || arena.inputHeld) {
              dispatchRuntime({ v: 1, id: envelope.id, t: 'editor.arena', payload: { phase: 'close', layout: [] } });
              send('editor.arenaInterrupted', { recovered: !arena.active });
              if (arena.active) {
                deferredRoomMessages.push(envelope);
                return;
              }
            }
          }
          active.handleNet(envelope.t, envelope.payload);
          /* Tells the room this build answers pause probes, so a starved CPU's slow answer is waited for (#3352). */
          if (envelope.t === 'net.start')
            send('net.pause.position', { epoch: envelope.payload.epoch, tick: active.clock.tick });
          return;
        case 'net.recovery':
          if (active.clock.paused) {
            const pending = deferredRecoveries.findIndex(
              (item) => item.scope === envelope.payload.scope && item.seat === envelope.payload.seat,
            );
            if (pending < 0) deferredRecoveries.push(envelope.payload);
            else if (deferredRecoveries[pending]!.tick <= envelope.payload.tick)
              deferredRecoveries[pending] = envelope.payload;
          } else active.handleNet(envelope.t, envelope.payload);
          return;
        case 'net.tick':
          if (!networkPaused && !networkProbing && !cancelPausePreparation)
            active.handleNet(envelope.t, envelope.payload);
          return;
        case 'net.pause.probe':
          networkProbing = true;
          send('net.pause.position', { epoch: envelope.payload.epoch, tick: active.clock.tick });
          return;
        case 'net.pause': {
          networkProbing = false;
          if (networkResumeTimer !== undefined) clearTimeout(networkResumeTimer);
          networkResumeTimer = undefined;
          const wasPreparing = cancelPausePreparation !== undefined;
          cancelPausePreparation?.();
          cancelPausePreparation = undefined;
          if (!networkPaused && (!lifecyclePaused || wasPreparing)) {
            captureCache?.pause();
            saveMachineState.current?.pause();
            active.discardPendingInput();
            active.clock.pause();
            active.instance.pause();
          }
          networkPaused = true;
          active.handleNet(envelope.t, envelope.payload);
          return;
        }
        case 'net.pause.prepare': {
          networkProbing = false;
          if (networkResumeTimer !== undefined) clearTimeout(networkResumeTimer);
          networkResumeTimer = undefined;
          cancelPausePreparation?.();
          cancelPausePreparation = undefined;
          const { epoch, tick } = envelope.payload;
          active.handleNet(envelope.t, envelope.payload);
          const stop = () => {
            cancelPausePreparation?.();
            cancelPausePreparation = undefined;
            captureCache?.pause();
            saveMachineState.current?.pause();
            active.discardPendingInput();
            active.clock.pause();
            active.instance.pause();
            networkPaused = true;
            active.handleNet('net.pause', { epoch, tick });
            send(active.clock.tick === tick ? 'net.pause.ack' : 'net.pause.late', { epoch, tick });
          };
          if (active.clock.tick >= tick) {
            stop();
            return;
          }
          cancelPausePreparation = active.clock.onReach(tick, stop);
          if (lifecyclePaused && !networkPaused && active.clock.paused) {
            active.instance.resume();
            active.clock.resume();
          }
          return;
        }
        case 'net.resume': {
          networkProbing = false;
          cancelPausePreparation?.();
          cancelPausePreparation = undefined;
          if (networkResumeTimer !== undefined) clearTimeout(networkResumeTimer);
          const release = () => {
            networkResumeTimer = undefined;
            if (networkPaused && !lifecyclePaused) {
              captureCache?.resume();
              active.discardPendingInput();
              active.instance.resume();
              active.clock.resume();
            }
            networkPaused = false;
            active.handleNet(envelope.t, envelope.payload);
            if (!lifecyclePaused) {
              deliverMenuResume();
              for (const recovery of deferredRecoveries.splice(0)) active.handleNet('net.recovery', recovery);
            }
          };
          const at = envelope.payload.at;
          const delay = typeof at === 'number' && Number.isFinite(at) ? Math.max(0, at - active.net.now().serverMs) : 0;
          if (delay > 0) networkResumeTimer = setTimeout(release, delay);
          else release();
          return;
        }
        case 'phase':
          events.push(++eventCursor, 'phase', envelope.payload);
          return;
      }
    } catch (error) {
      const code = envelope.t === 'save.restore' ? 'save_unsupported' : 'runtime_failed';
      send('error', { code, message: String(error) }, envelope.id);
    }
  }
}
