import {
  createGameFrame,
  parseReplay,
  type GameFrame,
  type GameFrameOptions,
  type GameLoadEvent,
  type ReplayRecord,
  replaySession,
  replayInputsThrough,
  type ReplayRunnerResult,
} from '@gm/host';
import type {
  ArenaUpdate,
  DesignDoc,
  Envelope,
  GameFault,
  GameManifest,
  GameToHost,
  HostToGame,
  Patch,
  PlacementResult,
  PlayerSettings,
  Pose,
  SaveData,
  SceneHead,
  TargetRef,
} from '@ogm/contracts/browser';
import { BRIDGE_MAX_BYTES, hostToGameSchema, SDK_PROTOCOL, unknownControlKeys } from '@ogm/contracts/browser';

import {
  dispatchGamepadEscape,
  gamepadHudDialog,
  menuHandledStart,
  registerGamepadStartOwner,
} from '../../lib/input/gamepad';
import { ctx as appAudio, master, node, ramp, getVolume, isMuted, onChange } from '../../lib/sound/context';
import { breadcrumb } from '../telemetry/telemetry';
import { api } from '../../lib/api/client';
import type { SceneRef } from '@ogm/contracts/browser';

type FrameLike = Pick<GameFrame, 'dispose' | 'on' | 'send' | 'setMode' | 'setSettings' | 'restoreSave'> & {
  iframe?: HTMLIFrameElement;
  bridge: Pick<GameFrame['bridge'], 'dropped'>;
  /** Optional so a test double need not answer diagnostics; `netInfo()` reports `undefined` when it cannot ask. */
  request?: GameFrame['request'];
  sendTracked?: GameFrame['sendTracked'];
  captureStill?: GameFrame['captureStill'];
  captureReport?: GameFrame['captureReport'];
  captureSave?: GameFrame['captureSave'];
  captureReplay?: GameFrame['captureReplay'];
  project?: GameFrame['project'];
  pick?: GameFrame['pick'];
  loadScene?: GameFrame['loadScene'];
  releaseAudio?: GameFrame['releaseAudio'];
};

export type GameLoadProgress = Extract<GameLoadEvent, { t: 'load.progress' }>['payload'];
export type GameLoadDone = Extract<GameLoadEvent, { t: 'load.done' }>['payload'];

/** The running scene's HD-2D as the game last reported it (`hd2d.scene`); `doc` is `null` when it has none. */
export type Hd2dReport = Extract<GameToHost, { t: 'hd2d.scene' }>['payload'];

export type GameLoadMeasurement = Pick<GameLoadDone, 'ms' | 'fetchedBytes' | 'cachedBytes'>;
export type GameFrameState = {
  bridgeState: 'connecting' | 'ready' | 'error';
  dropped: number;
  manifest?: GameManifest;
  /** The SDK can update its fallback checkpoint when capturing a manual Auto save. */
  manualAutoSave?: boolean;
  sceneLoading?: boolean;
  error?: string;
  errorCode?: string;
  /** Do not write over an existing save after startup restore failed. */
  startupSaveError?: boolean;
  /** Older builds cannot confirm a manual restore, so recovery requires a rebuilt game. */
  startupRecoveryUnavailable?: boolean;
  firstFrame?: boolean;
  load?: Pick<GameLoadProgress, 'phase' | 'loaded' | 'total'> & { done: boolean };
  /** The game's latest `host.pause.visible`; unset means visible, and a remount starts unset. */
  hostPauseVisible?: boolean;
  back?: { enabled: boolean; label?: string };
  /** The game's open `host.runOptions` request: the run-start sheet shows until `closeRunOptions`. */
  runOptions?: Extract<GameToHost, { t: 'host.runOptions' }>['payload'];
  /** Unset until the game reports; a game without the SDK's HD-2D never does. */
  hd2d?: Hd2dReport;
  editorPanels?: Record<string, { visible: boolean; values?: Record<string, unknown> }>;
};

export type ArenaFailure = { phase: ArenaUpdate['phase']; operationId?: string; message: string };

/** The game hides the host Pause control only in play, while its bridge is up; any failure shows it again. */
export function hidesHostPause(
  mode: 'play' | 'edit',
  state: Pick<GameFrameState, 'bridgeState' | 'hostPauseVisible' | 'back'>,
) {
  return mode === 'play' && state.bridgeState === 'ready' && state.hostPauseVisible === false && !state.back?.enabled;
}

export type GameFrameController = {
  state(): GameFrameState;
  releaseEntryAudio?(): void;
  setMode(mode: 'play' | 'edit'): void;
  focusGame?(): void;
  setSettings(settings: PlayerSettings): void;
  setEditorMusicMuted?(muted: boolean, defaults: PlayerSettings): void;
  applyDesign(rev: number, doc: DesignDoc, patches: readonly Patch[]): void;
  editorAction?(id: string): void;
  /** Loads a saved scene in a game that implements the scene-loading hook. */
  loadScene?(head: SceneHead): Promise<void>;
  editorArena?(update: ArenaUpdate): string | undefined;
  onArenaError?(callback: (failure: ArenaFailure) => void): () => void;
  onArenaApplied?(callback: (result: Extract<GameToHost, { t: 'editor.arenaApplied' }>['payload']) => void): () => void;
  onArenaInterrupted?(
    callback: (result: Extract<GameToHost, { t: 'editor.arenaInterrupted' }>['payload']) => void,
  ): () => void;
  pick(x: number, y: number): void;
  pickAt(x: number, y: number): Promise<TargetRef[]>;
  project(x: number, y: number, prefab?: string): Promise<[number, number, number] | null>;
  select(ids: readonly string[]): void;
  camera(mode: 'follow' | 'free', target?: string): void;
  /** Re-renders the running scene from an edited HD-2D document; absent where no game runs (previews). */
  applyHd2d?(doc: unknown, weather?: string): void;
  validatePlacement(prefab: string, pose: Pose, timeoutMs?: number): Promise<PlacementResult>;
  onPicked(callback: (targets: TargetRef[]) => void): () => void;
  onScreen(
    callback: (position: { id: string; x: number; y: number } | { id: string; offscreen: true }) => void,
  ): () => void;
  /** Send Back to a running game; static editor previews do not implement it. */
  back?(): void;
  /** Tell an external game that the player resumed from the host menu. */
  menuResume?(): void;
  /** Answer the game's run-start sheet: Play, or backed out. */
  closeRunOptions?(play: boolean): void;
  pause(): void;
  resume(): void;
  /** Keep play paused during an asynchronous capture, even if another control requests resume. */
  holdPause?(): (resume: boolean) => void;
  restoreSave(save: SaveData<unknown>): Promise<SaveData<unknown>>;
  confirmSaveRecovery(): void;
  /**
   * A `save.restore` the running build refused, as a failed Load rather than a frame error. The game keeps running.
   */
  onSaveLoadError(callback: (message: string) => void): () => void;
  sendRoomMessage(envelope: Envelope<string, unknown>): void;
  onSaveWrite(callback: (save: SaveData<unknown>) => void): () => void;
  /** Observe live writes without consuming the startup replay reserved for persistence. */
  observeSaveWrite?(callback: (save: SaveData<unknown>) => void): () => void;
  onEvent(callback: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => void): () => void;
  /**
   * `test.renderInfo`, or `undefined` when the game refused it (a published build answers `ok: false`) or did not answer
   * within `timeoutMs`. Read by the diagnostics overlay; nothing in the product path calls it.
   */
  netInfo(timeoutMs?: number): Promise<unknown>;
  captureStill(offsetMs: 0 | 5_000 | 10_000): Promise<{ image: string; fallback?: boolean } | undefined>;
  captureReport?(): Promise<string | undefined>;
  /** The running game serialized now. Rejects when the build cannot answer. */
  captureSave?: GameFrame['captureSave'];
  /** The design most recently sent to this game frame. */
  captureDesign?(): { rev: number; buildId: string; doc: DesignDoc };
  /** Changes whenever a design update is sent, including an update to the same revision. */
  captureDesignVersion?(): number;
  captureReplay?(): Promise<ReplayRecord | undefined>;
  /** Seek a saved replay in this frame. The game keeps rendering through its own assets. */
  seekReplay?(replay: ReplayRecord, tick: number): Promise<void>;
  /** Replay from its first keyframe and compare every recorded fingerprint. */
  verifyReplay?(replay: ReplayRecord): Promise<ReplayRunnerResult>;
  dispose(): void;
};

export type MountGameFrameOptions = {
  container: HTMLElement;
  gamesOrigin: string;
  gameId: string;
  buildId: string;
  preview?: boolean;
  live?: boolean;
  liveVersion?: string;
  authenticatedAssets?: boolean;
  previewTicket?: string;
  liveTicket?: string;
  snapshotId?: string;
  wasmThreads?: boolean;
  /** The embedding surface renders and handles the shared Back button. */
  hostBack?: boolean;
  allowGamepadBack?(): boolean;
  /** The embedding surface shows `host.runOptions` sheets (`state().runOptions`) and answers `closeRunOptions`. */
  runOptions?: boolean;
  /** Back had no handler in the game: reload it at its root screen. */
  onRootRequest?: () => void;
  draftGrant?: string;
  /** Keep an explicit grant for its build for the lifetime of the frame unless renewal is enabled. */
  sceneGrant?: string;
  /** Renew a published scene grant without reloading the running game. */
  refreshSceneGrant?: boolean;
  mode: 'play' | 'edit';
  gateEntryAudio?: boolean;
  design: { rev: number; doc: DesignDoc };
  build?: 'draft' | 'test' | 'published';
  replay?: { seed: number; maxEntries?: number };
  /** Query parameters the game boots with: a review deck's playable scenario (#608). */
  params?: Readonly<Record<string, string>>;
  /** Load an initial save while a compatible SDK holds simulation. */
  startupRestore?(manifest: GameManifest): Promise<SaveData<unknown> | undefined>;
  /** A failed continuation must not resume play from a different state. */
  failStartupOnRestoreError?: boolean;
  onStartupRestored?(): void;
  onStartupRestoreError?(error: unknown): void;
  resumeAfterStartup?(): boolean;
  /** Whether the embedding surface can release a lifecycle pause now. */
  canResume?(): boolean;
  create?(options: GameFrameOptions): FrameLike;
  onState?(state: GameFrameState): void;
  onSaveWrite?(payload: { saveSchemaVersion: number; data: unknown }): void;
  onEvent?(kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown): void;
  /** A non-fatal failure inside the game frame; the game keeps running. */
  onFault?(fault: GameFault): void;
  /** Whether the embedding surface delegates Start to the frame. */
  canHandleGamepadStart?(): boolean;
  /** Pause or another host menu has taken input, including before its dialog renders. */
  isHostMenuOpen?(): boolean;
  onPauseRequest?(): void;
  onRoomMessage?(envelope: Envelope<string, unknown>): void;
  onLoadDone?(measurement: GameLoadDone): void;
  onLoadStalled?(measurement: GameLoadMeasurement): void;
  /** The app plays the game's sound (iPhone, iPad) and the game has just started its first sound. */
  onAudioStart?(): void;
};

function startupTimer(isPaused: () => boolean) {
  let pending: { callback: () => void; timeout: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const refresh = () => {
    stop();
    if (!pending || isPaused()) return;
    const { callback, timeout } = pending;
    timer = setTimeout(() => {
      timer = undefined;
      pending = undefined;
      callback();
    }, timeout);
  };
  return {
    refresh,
    active: () => pending !== undefined,
    arm(callback: () => void, timeout: number) {
      pending = { callback, timeout };
      refresh();
    },
    clear() {
      pending = undefined;
      stop();
    },
  };
}

export function mountGameFrame(options: MountGameFrameOptions): GameFrameController {
  const trustedOrigin = new URL(options.gamesOrigin).origin;
  const hostAudio = hostOwnsGameAudio();
  const entryAudio = options.gateEntryAudio && hostAudio ? node(master, 0) : undefined;
  let wrongOriginDrops = 0;
  let disposed = false;
  let current: Omit<GameFrameState, 'dropped'> = { bridgeState: 'connecting' };
  type FrameDesign = { rev: number; doc: DesignDoc };
  type PendingDesign = { design: FrameDesign; id?: string };
  let appliedDesign: FrameDesign | undefined;
  let pendingDesign: PendingDesign | undefined;
  let sentDesignCount = 0;
  let frame!: FrameLike;
  let pauseHolds = 0;
  let startupRestorePending = options.startupRestore !== undefined;
  const resumeFrame = () => {
    if (!disposed && !startupRestorePending && pauseHolds === 0 && options.canResume?.() !== false)
      frame.send('lifecycle.resume', {});
  };
  const sendDesign = (rev: number, doc: DesignDoc, patches: readonly Patch[]) => {
    const prior = pendingDesign;
    const pending: PendingDesign = { design: { rev, doc } };
    pendingDesign = pending;
    sentDesignCount += 1;
    try {
      if (frame.sendTracked) {
        pending.id = frame.sendTracked('design.apply', { rev, doc, patches: [...patches] });
        if (!pending.id) throw new Error('Design update was not sent');
      } else if ((frame.send('design.apply', { rev, doc, patches: [...patches] }) as unknown) === false) {
        throw new Error('Design update was not sent');
      }
    } catch (error) {
      if (pendingDesign === pending) pendingDesign = prior;
      throw error;
    }
  };
  let stopEntryVolume: (() => void) | undefined;
  let entryReleased = false;
  const sendEntryLevel = (type: string) =>
    frame.iframe?.contentWindow?.postMessage({ type, volume: isMuted() ? 0 : getVolume() }, '*');
  const onEntryLoad = () => {
    if (entryReleased) sendEntryLevel('ogm.entry-audio.release.v1');
  };
  let loadObserved = false;
  let loadTerminal = false;
  let textEntryOpen = false;
  const loadStallTimer = startupTimer(() => textEntryOpen);
  const firstFrameTimer = startupTimer(() => textEntryOpen);
  let expectsFirstFrame = false;
  let lastLoadProgress: GameLoadProgress | undefined;
  const mountedAt = performance.now();
  let sceneWorkClosed = false;
  let sceneRateTimer: ReturnType<typeof setTimeout> | undefined;
  let sceneGrantTimer: ReturnType<typeof setTimeout> | undefined;
  const queuedSceneRequests: Extract<GameToHost, { t: 'scenes.request' }>['payload'][] = [];
  const sceneControllers = new Set<AbortController>();
  const closeSceneWork = () => {
    if (sceneWorkClosed) return;
    sceneWorkClosed = true;
    if (sceneRateTimer !== undefined) clearTimeout(sceneRateTimer);
    if (sceneGrantTimer !== undefined) clearTimeout(sceneGrantTimer);
    queuedSceneRequests.length = 0;
    for (const controller of sceneControllers) controller.abort();
  };
  type PlacementRequest = {
    prefab: string;
    pose: Pose;
    timeoutMs: number;
    resolve(result: PlacementResult): void;
  };
  const placementQueue: PlacementRequest[] = [];
  let activePlacement: (PlacementRequest & { timer: ReturnType<typeof setTimeout>; settled: boolean }) | undefined;
  let stopPlacement: () => void = () => undefined;
  const saveLoadErrors = new Set<(message: string) => void>();
  const arenaErrors = new Set<(failure: ArenaFailure) => void>();
  let arenaOperation = 0;
  let pendingStartupRestore: { resolve(): void; reject(error: Error): void } | undefined;
  let cancelStartupRestore: (() => void) | undefined;
  const startupWrites: SaveData<unknown>[] = [];
  let saveWriteSubscribers = 0;
  let startupWriteWindow = true;
  let currentMode = options.mode;
  const handlesSystemButtons = () =>
    currentMode === 'play' && current.bridgeState !== 'error' && !options.container.closest('[inert]');
  const handlesGamepadStart = () => handlesSystemButtons() && options.canHandleGamepadStart?.() !== false;
  let roomMessageSequence = 0;
  const emitRoomMessage = (type: GameToHost['t'], payload: unknown) => {
    roomMessageSequence += 1;
    options.onRoomMessage?.({ v: 1, id: `game-room-${roomMessageSequence}`, t: type, payload });
  };

  const snapshot = (): GameFrameState => ({ ...current, dropped: frame.bridge.dropped + wrongOriginDrops });
  const publish = () => options.onState?.(snapshot());
  const startupStopped = () =>
    disposed || current.errorCode === 'runtime-unsupported' || current.errorCode === 'runtime-out-of-memory';
  const handleTextEntryChange = (open: boolean) => {
    if (disposed || textEntryOpen === open) return;
    textEntryOpen = open;
    loadStallTimer.refresh();
    firstFrameTimer.refresh();
  };
  const armFirstFrameTimer = (timeoutMs = 20_000) => {
    firstFrameTimer.clear();
    if (!expectsFirstFrame || current.firstFrame || disposed) return;
    firstFrameTimer.arm(() => {
      if (disposed || current.firstFrame || current.bridgeState === 'error') return;
      loadStallTimer.clear();
      current = { ...current, bridgeState: 'error', error: 'first-frame-stalled', errorCode: 'first-frame-stalled' };
      publish();
    }, timeoutMs);
  };
  const stallLoad = () => {
    if (disposed || loadTerminal || lastLoadProgress === undefined) return;
    loadTerminal = true;
    current = { ...current, bridgeState: 'error', error: 'load-stalled', errorCode: 'load-stalled' };
    publish();
    options.onLoadStalled?.({
      ms: Math.max(0, Math.round(performance.now() - mountedAt)),
      fetchedBytes: Math.max(0, lastLoadProgress.loaded - lastLoadProgress.cachedBytes),
      cachedBytes: lastLoadProgress.cachedBytes,
    });
  };
  const handleLoad = (event: GameLoadEvent) => {
    if (disposed) return;
    if (current.bridgeState === 'error') {
      /*
       * A stall is a guess from silence. A game that was only busy (Blobs compiling its shaders reported nothing for
       * 20 s under load and kept "Try again" up over a running game, #1260) and then reports again is alive: recover.
       */
      if (current.errorCode !== 'load-stalled' && current.errorCode !== 'first-frame-stalled') return;
      if (current.errorCode === 'load-stalled') loadTerminal = false;
      current = { ...current, bridgeState: 'ready', error: undefined, errorCode: undefined };
    }
    if (event.t === 'load.frame') {
      firstFrameTimer.clear();
      current = { ...current, firstFrame: true };
      publish();
      return;
    }
    if (loadTerminal) return;
    if (event.t === 'load.done') {
      loadObserved = true;
      firstFrameTimer.clear();
      loadTerminal = true;
      loadStallTimer.clear();
      const load = current.load ?? { phase: 'ready' as const, loaded: 0, total: 0, done: false };
      current = {
        ...current,
        firstFrame: current.firstFrame,
        load: { ...load, done: true },
      };
      // Shader compilation can continue after asset loading; production has taken over 24 seconds to draw.
      armFirstFrameTimer(60_000);
      publish();
      options.onLoadDone?.(event.payload);
      return;
    }
    if (event.payload.phase === 'stream') return;
    loadObserved = true;
    firstFrameTimer.clear();
    lastLoadProgress = event.payload;
    loadStallTimer.arm(stallLoad, 20_000);
    current = {
      ...current,
      load: {
        phase: event.payload.phase,
        loaded: event.payload.loaded,
        total: event.payload.total,
        done: false,
      },
    };
    publish();
  };
  const observeOrigin = (event: MessageEvent) => {
    if (event.origin === trustedOrigin) return;
    if (
      (options.preview || options.live || options.draftGrant || options.authenticatedAssets) &&
      event.origin === 'null' &&
      event.source === options.container.querySelector('iframe')?.contentWindow
    )
      return;
    wrongOriginDrops += 1;
    publish();
  };
  window.addEventListener('message', observeOrigin);

  try {
    const create = options.create ?? createGameFrame;
    frame = create({
      container: options.container,
      gamesOrigin: trustedOrigin,
      gameId: options.gameId,
      buildId: options.buildId,
      ...(options.preview ? { preview: true } : {}),
      ...(options.live ? { live: true } : {}),
      ...(options.liveVersion ? { liveVersion: options.liveVersion } : {}),
      ...(options.authenticatedAssets ? { authenticatedAssets: true } : {}),
      ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
      ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
      ...(options.snapshotId ? { snapshotId: options.snapshotId } : {}),
      ...(options.draftGrant ? { draftGrant: options.draftGrant } : {}),

      build: options.build ?? 'draft',
      ...(options.params === undefined ? {} : { params: options.params }),
      mode: options.mode,
      // Merge previews also need COEP when opened within an isolated game document.
      wasmThreads: options.wasmThreads ?? window.crossOriginIsolated === true,
      ...(options.replay ? { replay: options.replay } : {}),
      gateEntryAudio: options.gateEntryAudio,
      ...(options.startupRestore ? { startupHold: true } : {}),
      playerIndex: 0,
      capabilities: [
        'scenes',
        'events.achievement',
        ...(options.hostBack ? ['host.back'] : []),
        ...(options.onPauseRequest ? ['host.pause', 'host.menuResume'] : []),
        ...(options.runOptions ? ['host.runOptions'] : []),
      ],
      ...(hostAudio
        ? {
            audioOutput: {
              context: appAudio,
              destination: entryAudio ?? appAudio.destination,
              ...(options.onAudioStart ? { onStart: options.onAudioStart } : {}),
            },
          }
        : {}),
      role: () => 'owner',
      /*
       * The handshake waits for the game's entry module to download and run. Over Funnel from a busy host that took
       * 7-12 s for Dusk Helm (2026-11-24) and 10 s showed "Try again" before the title; slow loads after the handshake
       * have their own 20 s stall timer, so this only guards a frame that never answers.
       */
      readyTimeoutMs: 30_000,
      onSystemButton: (button, input) => {
        if (disposed) return;
        if (button === 'pause') {
          if (!options.onPauseRequest || !handlesGamepadStart()) return;
          // The app can consume Start before a route change gives this frame control.
          if (input.button === 'start' && menuHandledStart(input.deviceIndex)) return;
          if (!dispatchGamepadEscape()) options.onPauseRequest();
        } else if (
          options.hostBack &&
          handlesSystemButtons() &&
          current.back?.enabled &&
          options.allowGamepadBack?.() !== false &&
          !options.isHostMenuOpen?.() &&
          !gamepadHudDialog()
        ) {
          frame.send('navigation.back', {});
        }
      },
      onReady: (manifest, marks, startupHold, manualAutoSave, sceneLoading) => {
        if (current.bridgeState === 'error') return;
        /* A game built on a newer core than this app: it plays with today's controls; the note rides with any crash. */
        const ignored = unknownControlKeys(manifest.inputs.controls);
        if (ignored.length > 0) {
          console.warn(`game manifest: ignored control keys this app does not know: ${ignored.join(', ')}`);
          breadcrumb(`manifest ignored control keys ${ignored.join(',')}`);
        }
        // The games host forwards the existing game-ready event for legacy builds; new SDKs also send load.frame.
        expectsFirstFrame = true;
        sendDesign(options.design.rev, options.design.doc, []);
        const finish = () => {
          if (disposed || current.bridgeState === 'error') return;
          startupRestorePending = false;
          if (startupHold && (options.resumeAfterStartup?.() ?? true)) resumeFrame();
          current = {
            ...current,
            bridgeState: 'ready',
            manifest,
            manualAutoSave,
            sceneLoading,
            load: loadObserved ? current.load : { phase: 'ready', loaded: 0, total: 0, done: true },
          };
          armFirstFrameTimer(loadObserved && current.load?.done ? 60_000 : 20_000);
          emitRoomMessage('ready', { protocol: SDK_PROTOCOL, manifest, marks });
          publish();
        };
        if (!options.startupRestore) {
          finish();
          return;
        }
        let timer: ReturnType<typeof setTimeout>;
        let restoring = true;
        const deadline = new Promise<void>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('save restore timed out')), 10_000);
          cancelStartupRestore = () => {
            restoring = false;
            pendingStartupRestore?.resolve();
            resolve();
          };
        });
        const restore = Promise.resolve().then(async () => {
          if (startupStopped()) return;
          const save = await options.startupRestore!(manifest);
          if (!restoring || startupStopped() || (currentMode !== 'play' && !options.onStartupRestored) || !save) return;
          if (current.bridgeState === 'error') throw new Error('startup design failed');
          if (!startupHold) {
            current = { ...current, startupRecoveryUnavailable: true };
            throw new Error('game cannot hold startup');
          }
          await new Promise<void>((resolve, reject) => {
            pendingStartupRestore = { resolve, reject };
            frame.send('save.restore', save);
          });
          if (restoring && !disposed && (currentMode === 'play' || options.onStartupRestored)) {
            if (options.onStartupRestored && (!appliedDesign || pendingDesign)) {
              throw new Error('startup design was not confirmed');
            }
            options.onStartupRestored?.();
          }
        });
        void Promise.race([restore, deadline])
          .catch((error: unknown) => {
            if (!startupStopped()) {
              current = {
                ...current,
                startupSaveError: true,
                ...(options.failStartupOnRestoreError
                  ? { bridgeState: 'error', error: 'startup-restore-failed', errorCode: 'startup-restore-failed' }
                  : {}),
                ...(!startupHold ? { startupRecoveryUnavailable: true } : {}),
              };
              startupWrites.length = 0;
              startupWriteWindow = false;
              if (options.failStartupOnRestoreError) {
                loadStallTimer.clear();
                firstFrameTimer.clear();
                publish();
              }
              options.onStartupRestoreError?.(error);
            }
          })
          .finally(() => {
            restoring = false;
            clearTimeout(timer);
            pendingStartupRestore = undefined;
            cancelStartupRestore = undefined;
            finish();
          });
      },
      onLoad: handleLoad,
      onSceneStartupProgress: () => {
        if (loadStallTimer.active()) loadStallTimer.arm(stallLoad, 20_000);
      },
      onTextEntryChange: handleTextEntryChange,
      onSaveWrite: options.onSaveWrite,
      onEvent: options.onEvent,
      onFault: options.onFault,
      onFatal: closeSceneWork,
      onError: (failure) => {
        /* The game declined an optional command (a camera mode, selection) or an HD-2D edit, and keeps running. */
        if (failure.code === 'unsupported' || failure.code === 'hd2d_rejected') return;
        if (failure.code === 'apply_failed') {
          appliedDesign = undefined;
          pendingDesign = undefined;
          pendingStartupRestore?.reject(new Error(failure.message));
          pendingStartupRestore = undefined;
        }
        const arenaFailure = /^editor_arena_(edit|play|reset|close)_failed$/u.exec(failure.code);
        if (arenaFailure) {
          const operationId = 'operationId' in failure ? failure.operationId : undefined;
          if (
            operationId !== undefined &&
            (typeof operationId !== 'string' || operationId.length === 0 || operationId.length > 64)
          )
            return;
          for (const callback of arenaErrors) {
            callback({
              phase: arenaFailure[1] as ArenaUpdate['phase'],
              message: failure.message,
              ...(typeof operationId === 'string' ? { operationId } : {}),
            });
          }
          return;
        }
        /*
         * Only a `save.restore` dispatch answers `save_unsupported`, so this is a Load the build cannot read, not a
         * broken frame: report it to the pause dialog and leave the game running.
         */
        if (failure.code === 'save_unsupported') {
          if (pendingStartupRestore) {
            pendingStartupRestore.reject(new Error(failure.message));
            pendingStartupRestore = undefined;
            return;
          }
          for (const callback of saveLoadErrors) callback(failure.message);
          return;
        }
        if (failure.code === 'boot_failed') closeSceneWork();
        loadStallTimer.clear();
        firstFrameTimer.clear();
        current = { ...current, bridgeState: 'error', error: failure.message, errorCode: failure.code };
        if (startupStopped()) cancelStartupRestore?.();
        publish();
      },
    });
  } catch (error) {
    entryAudio?.disconnect();
    window.removeEventListener('message', observeOrigin);
    throw error;
  }
  if (options.gateEntryAudio) frame.iframe?.addEventListener('load', onEntryLoad);

  const stopDesignApplied = frame.on('design.applied', ({ rev }, replyTo) => {
    if (!pendingDesign || pendingDesign.design.rev !== rev) return;
    if (pendingDesign.id !== replyTo && (replyTo || sentDesignCount !== 1)) return;
    appliedDesign = pendingDesign.design;
    pendingDesign = undefined;
  });
  const stopStartupRestore = frame.on('save.restored', () => {
    if (pendingStartupRestore) pendingStartupRestore.resolve();
    pendingStartupRestore = undefined;
  });
  const stopStartupWrites = frame.on('save.write', (save) => {
    const migration = (save as { reason?: string }).reason === 'migration';
    if (
      currentMode === 'play' &&
      (startupWriteWindow || (current.startupSaveError && migration)) &&
      saveWriteSubscribers === 0
    ) {
      if (startupWrites.length === 4) startupWrites.shift();
      startupWrites.push(save);
    }
  });
  const finishPlacement = (result: PlacementResult) => {
    const request = activePlacement;
    if (request === undefined) return;
    clearTimeout(request.timer);
    activePlacement = undefined;
    if (!request.settled) request.resolve(result);
    sendNextPlacement();
  };
  const sendNextPlacement = () => {
    if (disposed || activePlacement !== undefined) return;
    const request = placementQueue.shift();
    if (request === undefined) return;
    const timer = setTimeout(() => {
      if (activePlacement === undefined || activePlacement.resolve !== request.resolve) return;
      activePlacement.settled = true;
      request.resolve({ ok: false, reason: 'Placement validation timed out.' });
    }, request.timeoutMs);
    activePlacement = { ...request, timer, settled: false };
    frame.send('editor.validatePlacement', { prefab: request.prefab, pose: request.pose });
  };
  stopPlacement = frame.on('editor.placement', finishPlacement);
  const stopHostPause = frame.on('host.pause.visible', ({ visible }) => {
    if (disposed || current.hostPauseVisible === visible) return;
    current = { ...current, hostPauseVisible: visible };
    publish();
  });
  const stopPauseRequest = frame.on('host.pause', () => {
    if (!disposed) options.onPauseRequest?.();
  });
  const stopRunOptions = frame.on('host.runOptions', (request) => {
    if (disposed) return;
    current = { ...current, runOptions: request };
    publish();
  });
  let activeSceneRequests = 0;
  const recentSceneRequests: number[] = [];
  let sceneGrant = options.sceneGrant ?? options.draftGrant;
  let hasPlayerSceneGrant = Boolean(options.sceneGrant);
  const sceneGrantIsPinned = options.sceneGrant !== undefined && !options.refreshSceneGrant;
  function acceptSceneGrant(grant: string | undefined) {
    if (sceneWorkClosed || sceneGrantIsPinned || !grant) return;
    sceneGrant = grant;
    hasPlayerSceneGrant = true;
  }
  const sceneAccessQuery = new URLSearchParams({
    build: options.buildId,
    ...(options.snapshotId ? { snapshot: options.snapshotId } : {}),
  });
  async function renewSceneGrant() {
    if (sceneWorkClosed) return;
    const controller = new AbortController();
    sceneControllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const result = await api<{ grant: string }>(
        `/games/${encodeURIComponent(options.gameId)}/scene-access?${sceneAccessQuery}`,
        {
          signal: controller.signal,
          maxResponseBytes: 4096,
        },
      );
      acceptSceneGrant(result.grant);
    } catch {
      // Keep the last valid grant across temporary failures or replacement of the running build.
    } finally {
      clearTimeout(timeout);
      sceneControllers.delete(controller);
      if (!sceneWorkClosed) sceneGrantTimer = setTimeout(renewSceneGrant, hasPlayerSceneGrant ? 5 * 60_000 : 30_000);
    }
  }
  if (options.refreshSceneGrant)
    sceneGrantTimer = setTimeout(renewSceneGrant, hasPlayerSceneGrant ? 5 * 60_000 : 30_000);
  function startSceneRequest(request: Extract<GameToHost, { t: 'scenes.request' }>['payload']) {
    const { requestId } = request;
    activeSceneRequests++;
    const controller = new AbortController();
    sceneControllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 8_000);
    const root = `/games/${encodeURIComponent(options.gameId)}/scenes`;
    const result =
      request.kind === 'list'
        ? api<{ scenes: SceneRef[]; grant?: string }>(`${root}?build=${encodeURIComponent(options.buildId)}`, {
            signal: controller.signal,
            maxResponseBytes: BRIDGE_MAX_BYTES - 1024,
            ...(sceneGrant ? { headers: { 'x-ogm-scene-grant': sceneGrant } } : {}),
          }).then(({ scenes, grant }) => {
            acceptSceneGrant(grant);
            return { kind: 'list' as const, scenes };
          })
        : api<{ head: SceneHead; grant?: string }>(
            `${root}/${encodeURIComponent(request.ref.scene)}?build=${encodeURIComponent(options.buildId)}&rev=${request.ref.rev}&hash=${request.ref.hash}`,
            {
              signal: controller.signal,
              maxResponseBytes: BRIDGE_MAX_BYTES - 1024,
              ...(sceneGrant ? { headers: { 'x-ogm-scene-grant': sceneGrant } } : {}),
            },
          ).then(({ head, grant }) => {
            acceptSceneGrant(grant);
            return { kind: 'read' as const, head };
          });
    void result
      .then((payload) => {
        if (sceneWorkClosed) return;
        // Include room for the envelope, so an oversized response fails instead of silently timing out.
        if (new TextEncoder().encode(JSON.stringify(payload)).length > BRIDGE_MAX_BYTES - 1024) {
          frame.send('scenes.result', { requestId, ok: false });
        } else frame.send('scenes.result', { requestId, ok: true, ...payload });
      })
      .catch(() => {
        if (!sceneWorkClosed) frame.send('scenes.result', { requestId, ok: false });
      })
      .finally(() => {
        clearTimeout(timeout);
        sceneControllers.delete(controller);
        activeSceneRequests--;
        drainSceneRequests();
      });
  }
  function drainSceneRequests() {
    if (sceneWorkClosed) return;
    const now = performance.now();
    while (recentSceneRequests[0] !== undefined && now - recentSceneRequests[0] >= 1_000) recentSceneRequests.shift();
    while (queuedSceneRequests.length && activeSceneRequests < 4 && recentSceneRequests.length < 12) {
      recentSceneRequests.push(now);
      startSceneRequest(queuedSceneRequests.shift()!);
    }
    if (queuedSceneRequests.length && recentSceneRequests.length >= 12 && !sceneRateTimer) {
      sceneRateTimer = setTimeout(
        () => {
          sceneRateTimer = undefined;
          drainSceneRequests();
        },
        Math.max(1, 1_001 - (now - recentSceneRequests[0]!)),
      );
    }
  }
  const stopScenes = frame.on('scenes.request', (request) => {
    if (sceneWorkClosed) return;
    if (activeSceneRequests + queuedSceneRequests.length >= 8) {
      frame.send('scenes.result', { requestId: request.requestId, ok: false });
      return;
    }
    queuedSceneRequests.push(request);
    drainSceneRequests();
  });
  const stopBack = frame.on('host.back', (back) => {
    if (disposed) return;
    current = { ...current, back };
    publish();
  });
  const stopRootRequest = frame.on('host.root', () => {
    if (!disposed) options.onRootRequest?.();
  });
  const stopHd2d = frame.on('hd2d.scene', (report) => {
    if (disposed) return;
    current = { ...current, hd2d: report };
    publish();
  });
  const stopEditorPanels = frame.on('editor.panels.set', ({ panels }) => {
    if (current.manifest) {
      const declared = new Map<string, NonNullable<GameManifest['editorPanels']>[number]>(
        current.manifest.editorPanels?.map((panel) => [panel.id, panel]) ?? [],
      );
      current = {
        ...current,
        editorPanels: Object.fromEntries(
          panels.flatMap(({ id, visible, values }) => {
            const panel = declared.get(id);
            if (!panel) return [];
            const controls = new Set(panel.controls);
            const currentValues = Object.fromEntries(
              Object.entries(values ?? {}).filter(([controlId]) => controls.has(controlId)),
            );
            return [[id, { visible, values: currentValues }]];
          }),
        ),
      };
      publish();
    }
  });
  const stopRoomMessages = (
    [
      'net.input',
      'net.snapshot',
      'net.event',
      'net.inputs',
      'net.state',
      'net.checksum',
      'net.recovery.request',
      'net.recovery',
      'net.ready',
      'net.room.create',
      'net.room.join',
      'net.room.leave',
      'net.start.request',
      'net.pause.ack',
      'net.pause.late',
      'net.pause.position',
    ] as const
  ).map((type) => frame.on(type, (payload) => emitRoomMessage(type, payload)));
  const stopGamepadStart = options.onPauseRequest && registerGamepadStartOwner(handlesGamepadStart);

  let currentSettings: PlayerSettings | undefined;
  let editorMusicMuted = false;
  const sendSettings = () => {
    if (currentSettings) frame.setSettings(editorMusicMuted ? { ...currentSettings, musicVolume: 0 } : currentSettings);
  };

  return {
    state: snapshot,
    releaseEntryAudio: () => {
      if (entryAudio) ramp(entryAudio, 1, 1.2);
      frame.releaseAudio?.();
      entryReleased = true;
      sendEntryLevel('ogm.entry-audio.release.v1');
      stopEntryVolume?.();
      stopEntryVolume = onChange(() => sendEntryLevel('ogm.entry-audio.level.v1'));
    },
    captureReport: () => frame.captureReport?.() ?? Promise.resolve(undefined),
    captureSave: (payload) => frame.captureSave?.(payload) ?? Promise.reject(new Error('Snapshot capture unavailable')),
    captureDesign: () => {
      if (!appliedDesign || pendingDesign) throw new Error('Design update is not confirmed');
      return structuredClone({ ...appliedDesign, buildId: options.buildId });
    },
    captureDesignVersion: () => sentDesignCount,
    captureReplay: () => frame.captureReplay?.() ?? Promise.resolve(undefined),
    seekReplay: async (replay, targetTick) => {
      if (!frame.request) throw new Error('game frame does not support replay');
      const record = parseReplay(replay);
      if (!record.meta.replayable) throw new Error('replay is marked non-replayable');
      if (record.meta.game !== options.gameId || record.meta.buildId !== options.buildId)
        throw new Error('replay belongs to a different game build');
      const keyframe =
        [...record.keyframes].reverse().find((entry) => entry.tick <= targetTick && entry.rngState !== undefined) ??
        record.keyframes[0];
      if (!keyframe) throw new Error('replay has no keyframe before this tick');
      await frame.request('test.restore', {
        save: { saveSchemaVersion: 1, data: keyframe.state },
        tick: keyframe.tick,
      });
      await frame.request('test.setSeed', {
        seed: record.meta.seed,
        ...(keyframe.rngState ? { state: keyframe.rngState } : {}),
      });
      await replayInputsThrough(record.inputs, keyframe.tick, targetTick, {
        renderAt: async (ms) => void (await frame.request!('test.renderAt', { ms })),
        inject: async (action) => void (await frame.request!('test.inject', action)),
      });
    },
    verifyReplay: async (replay) => {
      if (!frame.request) throw new Error('game frame does not support replay');
      const record = parseReplay(replay);
      if (record.meta.game !== options.gameId || record.meta.buildId !== options.buildId)
        throw new Error('replay belongs to a different game build');
      frame.send('lifecycle.pause', {});
      const request = frame.request.bind(frame);
      try {
        return await replaySession(record, {
          setSeed: async (seed, state) => void (await request('test.setSeed', { seed, ...(state ? { state } : {}) })),
          restore: async (state, tick) =>
            void (await request('test.restore', {
              save: { saveSchemaVersion: 1, data: state },
              ...(tick === undefined ? {} : { tick }),
            })),
          renderAt: async (ms) => void (await request('test.renderAt', { ms })),
          inject: async (action) => void (await request('test.inject', action)),
          text: async () => (await request('test.renderGameToText', {})) as { tick: number; state: unknown } | null,
        });
      } finally {
        resumeFrame();
      }
    },
    setMode: (mode) => {
      currentMode = mode;
      if (mode !== 'play') {
        startupWrites.length = 0;
        startupWriteWindow = false;
      }
      frame.setMode(mode);
    },
    focusGame: () => frame.iframe?.focus(),
    setSettings: (settings) => {
      currentSettings = settings;
      sendSettings();
    },
    setEditorMusicMuted: (muted, defaults) => {
      currentSettings ??= defaults;
      editorMusicMuted = muted;
      sendSettings();
    },
    applyDesign: (rev, doc, patches) => {
      sendDesign(rev, doc, patches);
    },
    editorAction: (id) => {
      frame.send('editor.action', { id });
    },
    loadScene: async (head) => {
      if (disposed || current.bridgeState !== 'ready' || !current.sceneLoading || !frame.loadScene) {
        throw new Error('Scene loading unavailable');
      }
      // The editor can be playing the game. Bracket the request with mode messages, in bridge order.
      if (currentMode === 'edit') return frame.loadScene(head);
      frame.setMode('edit');
      try {
        return frame.loadScene(head);
      } finally {
        frame.setMode(currentMode);
      }
    },
    editorArena: (update) => {
      const operationId = `arena-${++arenaOperation}`;
      frame.send('editor.arena', { ...update, operationId });
      return operationId;
    },
    onArenaError: (callback) => {
      arenaErrors.add(callback);
      return () => arenaErrors.delete(callback);
    },
    onArenaApplied: (callback) => frame.on('editor.arenaApplied', callback),
    onArenaInterrupted: (callback) => frame.on('editor.arenaInterrupted', callback),
    pick: (x, y) => {
      frame.send('editor.pick', { x, y });
    },
    pickAt: (x, y) => frame.pick?.(x, y) ?? Promise.reject(new Error('correlated picking unavailable')),
    project: (x, y, prefab) =>
      (prefab === undefined ? frame.project?.(x, y) : frame.project?.(x, y, prefab)) ?? Promise.resolve(null),
    select: (ids) => {
      frame.send('editor.select', { ids: [...ids] });
    },
    camera: (mode, target) => {
      frame.send('editor.camera', target === undefined ? { mode } : { mode, target });
    },
    applyHd2d: (doc, weather) => {
      frame.send('hd2d.apply', weather === undefined ? { doc } : { doc, weather });
    },
    validatePlacement: (prefab, pose, timeoutMs = 3_000) =>
      new Promise((resolve) => {
        placementQueue.push({ prefab, pose, timeoutMs, resolve });
        sendNextPlacement();
      }),
    back: () => frame.send('navigation.back', {}),
    menuResume: () => frame.send('navigation.menuResume', {}),
    closeRunOptions: (play) => {
      if (disposed || !current.runOptions) return;
      const next = { ...current };
      delete next.runOptions;
      current = next;
      publish();
      frame.send('run.options.closed', { play });
    },
    onPicked: (callback) => frame.on('editor.picked', ({ targets }) => callback(targets)),
    onScreen: (callback) => frame.on('editor.screen', callback),
    pause: () => {
      frame.send('lifecycle.pause', {});
    },
    resume: resumeFrame,
    holdPause: () => {
      pauseHolds += 1;
      try {
        frame.send('lifecycle.pause', {});
      } catch (error) {
        pauseHolds -= 1;
        throw error;
      }
      let held = true;
      return (resume) => {
        if (!held) return;
        held = false;
        pauseHolds -= 1;
        if (resume) resumeFrame();
      };
    },
    restoreSave: async (save) => {
      if (!frame.restoreSave) throw new Error('Save restore unavailable');
      const restored = await frame.restoreSave(save);
      startupWrites.length = 0;
      return restored;
    },
    confirmSaveRecovery: () => {
      if (current.startupSaveError) {
        current = { ...current, startupSaveError: false };
        publish();
      }
    },
    onSaveLoadError: (callback) => {
      saveLoadErrors.add(callback);
      return () => saveLoadErrors.delete(callback);
    },
    sendRoomMessage: (envelope) => {
      const parsed = hostToGameSchema.safeParse(envelope);
      if (!parsed.success || parsed.data.t === 'hello') return;
      const message = parsed.data;
      const send = frame.send as (type: Exclude<HostToGame['t'], 'hello'>, payload: unknown) => void;
      send(message.t, message.payload);
    },
    netInfo: (timeoutMs = 1_000) =>
      new Promise((resolve) => {
        if (disposed) {
          resolve(undefined);
          return;
        }
        if (frame.request === undefined) {
          resolve(undefined);
          return;
        }
        const timer = setTimeout(() => resolve(undefined), timeoutMs);
        void frame
          .request('test.renderInfo', {})
          .then((reply: unknown) => {
            clearTimeout(timer);
            resolve(reply);
          })
          .catch(() => {
            clearTimeout(timer);
            resolve(undefined);
          });
      }),
    captureStill: (offsetMs) =>
      disposed || frame.captureStill === undefined ? Promise.resolve(undefined) : frame.captureStill(offsetMs),
    onSaveWrite: (callback) => {
      startupWriteWindow = false;
      saveWriteSubscribers += 1;
      const stop = frame.on('save.write', (save) => {
        if (currentMode === 'play') callback(save);
      });
      for (const save of startupWrites.splice(0)) callback(save);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        saveWriteSubscribers -= 1;
        stop();
      };
    },
    observeSaveWrite: (callback) =>
      frame.on('save.write', (save) => {
        if (currentMode === 'play') callback(save);
      }),
    onEvent: (callback) => frame.on('event', ({ kind, payload }) => callback(kind, payload)),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      cancelStartupRestore?.();
      loadStallTimer.clear();
      firstFrameTimer.clear();
      stopGamepadStart?.();
      saveLoadErrors.clear();
      arenaErrors.clear();
      window.removeEventListener('message', observeOrigin);
      stopDesignApplied();
      stopStartupRestore();
      stopStartupWrites();
      stopPlacement();
      stopHostPause();
      stopPauseRequest();
      stopRunOptions();
      stopScenes();
      closeSceneWork();
      stopBack();
      stopRootRequest();
      stopHd2d();
      stopEditorPanels();
      for (const stop of stopRoomMessages) stop();
      if (activePlacement !== undefined) {
        clearTimeout(activePlacement.timer);
        if (!activePlacement.settled) activePlacement.resolve({ ok: false, reason: 'Game closed.' });
        activePlacement = undefined;
      }
      for (const request of placementQueue.splice(0)) {
        request.resolve({ ok: false, reason: 'Game closed.' });
      }
      frame.iframe?.removeEventListener('load', onEntryLoad);
      frame.dispose();
      stopEntryVolume?.();
      entryAudio?.disconnect();
    },
  };
}

/*
 * On iPhone and iPad a game frame's own Web Audio stayed silent while the app's sounds played (#1636), so there the app
 * plays the game's sound itself. `?hostAudio=1|0` forces it on or off and is remembered on that device. The games host's
 * OGM_GAMES_AUDIO_OUTPUT=false turns the hand-off off everywhere without a deploy.
 */
export function hostOwnsGameAudio(): boolean {
  let forced = new URLSearchParams(window.location.search).get('hostAudio');
  try {
    if (forced === '1' || forced === '0') localStorage.setItem('ogm.hostAudio', forced);
    else forced = localStorage.getItem('ogm.hostAudio');
  } catch {
    /* private mode: the query still applies to this visit */
  }
  if (forced === '1' || forced === '0') return forced === '1';
  return (
    /iP(?:hone|ad|od)/u.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}
