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
  SceneDoc,
  TargetRef,
} from '@ogm/contracts/browser';
import { hostToGameSchema, SDK_PROTOCOL, unknownControlKeys } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';

import { ctx as appAudio, master, node, ramp, getVolume, isMuted, onChange } from '../../lib/sound/context';
import { breadcrumb } from '../telemetry/telemetry';

type FrameLike = Pick<GameFrame, 'dispose' | 'on' | 'send' | 'setMode' | 'setSettings' | 'restoreSave'> & {
  iframe?: HTMLIFrameElement;
  bridge: Pick<GameFrame['bridge'], 'dropped'> & Partial<Pick<GameFrame['bridge'], 'supportsFreshStill'>>;
  /** Optional so a test double need not answer diagnostics; `netInfo()` reports `undefined` when it cannot ask. */
  request?: GameFrame['request'];
  captureStill?: GameFrame['captureStill'];
  captureReport?: GameFrame['captureReport'];
  captureSave?: GameFrame['captureSave'];
  captureReplay?: GameFrame['captureReplay'];
  project?: GameFrame['project'];
  pick?: GameFrame['pick'];
  releaseAudio?: GameFrame['releaseAudio'];
  changeLiveMode?: GameFrame['changeLiveMode'];
  applyScene?: GameFrame['applyScene'];
  applyLiveDesign?: GameFrame['applyLiveDesign'];
};

type LiveDesign = Extract<HostToGame, { t: 'design.apply' }>['payload'];

export type GameLoadProgress = Extract<GameLoadEvent, { t: 'load.progress' }>['payload'];
export type GameLoadDone = Extract<GameLoadEvent, { t: 'load.done' }>['payload'];

/** The running scene's HD-2D as the game last reported it (`hd2d.scene`); `doc` is `null` when it has none. */
export type Hd2dReport = Extract<GameToHost, { t: 'hd2d.scene' }>['payload'];

export type GameLoadMeasurement = Pick<GameLoadDone, 'ms' | 'fetchedBytes' | 'cachedBytes'>;
export type GameFrameState = {
  bridgeState: 'connecting' | 'ready' | 'error';
  dropped: number;
  manifest?: GameManifest;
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
  setArenaMode?(mode: 'play' | 'edit'): void;
  switchLiveMode?(mode: 'play' | 'edit'): Promise<void>;
  applyScene?(doc: SceneDoc): void;
  focusGame?(): void;
  setSettings(settings: PlayerSettings): void;
  setEditorMusicMuted?(muted: boolean, defaults: PlayerSettings): void;
  applyDesign(rev: number, doc: DesignDoc, patches: readonly Patch[]): void;
  /** Show a transient transform while keeping the acknowledged design queue bounded. */
  previewDesign?(rev: number, doc: DesignDoc, patches: readonly Patch[]): void;
  editorAction?(id: string): void;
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
  captureStill(
    offsetMs: 0 | 5_000 | 10_000,
    fresh?: boolean,
  ): Promise<{ image: string; fallback?: boolean; capturedAt?: number } | undefined>;
  supportsFreshStill?(): boolean;
  captureReport?(): Promise<string | undefined>;
  /** The running game serialized now, for a named snapshot (#2330); rejects when the build cannot answer. */
  captureSave?(): Promise<SaveData<unknown>>;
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
  /** The embedding surface renders and handles the shared Back button. */
  hostBack?: boolean;
  /** The embedding surface shows `host.runOptions` sheets (`state().runOptions`) and answers `closeRunOptions`. */
  runOptions?: boolean;
  /** Back had no handler in the game: reload it at its root screen. */
  onRootRequest?: () => void;
  draftGrant?: string;
  mode: 'play' | 'edit';
  /** Only a creator's solo session may use the live edit bridge. */
  allowLiveEdit?: boolean | (() => boolean);
  onLiveEditError?(): void;
  onLiveEditUnrecoverable?(recoverTo?: 'play'): void;
  gateEntryAudio?: boolean;
  design: { rev: number; doc: DesignDoc };
  build?: 'draft' | 'test' | 'published';
  replay?: { seed: number; maxEntries?: number };
  /** Query parameters the game boots with: a review deck's playable scenario (#608). */
  params?: Readonly<Record<string, string>>;
  /** Load an initial save while a compatible SDK holds simulation. */
  startupRestore?(manifest: GameManifest): Promise<SaveData<unknown> | undefined>;
  onStartupRestoreError?(error: unknown): void;
  resumeAfterStartup?(): boolean;
  create?(options: GameFrameOptions): FrameLike;
  onState?(state: GameFrameState): void;
  onSaveWrite?(payload: { saveSchemaVersion: number; data: unknown }): void;
  onEvent?(kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown): void;
  /** A non-fatal failure inside the game frame; the game keeps running. */
  onFault?(fault: GameFault): void;
  onPauseRequest?(): void;
  onRoomMessage?(envelope: Envelope<string, unknown>): void;
  onLoadDone?(measurement: GameLoadDone): void;
  onLoadStalled?(measurement: GameLoadMeasurement): void;
  /** The app plays the game's sound (iPhone, iPad) and the game has just started its first sound. */
  onAudioStart?(): void;
};

export function mountGameFrame(options: MountGameFrameOptions): GameFrameController {
  const trustedOrigin = new URL(options.gamesOrigin).origin;
  const hostAudio = hostOwnsGameAudio();
  const entryAudio = options.gateEntryAudio && hostAudio ? node(master, 0) : undefined;
  let wrongOriginDrops = 0;
  let disposed = false;
  let current: Omit<GameFrameState, 'dropped'> = { bridgeState: 'connecting' };
  let frame!: FrameLike;
  let stopEntryVolume: (() => void) | undefined;
  let entryReleased = false;
  const sendEntryLevel = (type: string) =>
    frame.iframe?.contentWindow?.postMessage({ type, volume: isMuted() ? 0 : getVolume() }, '*');
  const onEntryLoad = () => {
    if (entryReleased) sendEntryLevel('ogm.entry-audio.release.v1');
  };
  let loadObserved = false;
  let loadTerminal = false;
  let loadStallTimer: ReturnType<typeof setTimeout> | undefined;
  let firstFrameTimer: ReturnType<typeof setTimeout> | undefined;
  let expectsFirstFrame = false;
  let lastLoadProgress: GameLoadProgress | undefined;
  const mountedAt = performance.now();
  type PlacementRequest = {
    prefab: string;
    pose: Pose;
    timeoutMs: number;
    resolve(result: PlacementResult): void;
    timer?: ReturnType<typeof setTimeout>;
    settled: boolean;
  };
  const placementQueue: PlacementRequest[] = [];
  let activePlacement: PlacementRequest | undefined;
  let stopPlacement: () => void = () => undefined;
  const saveLoadErrors = new Set<(message: string) => void>();
  const arenaErrors = new Set<(failure: ArenaFailure) => void>();
  let arenaOperation = 0;
  let pendingStartupRestore: { resolve(): void; reject(error: Error): void } | undefined;
  const startupWrites: SaveData<unknown>[] = [];
  const saveWriteListeners = new Set<(save: SaveData<unknown>) => void>();
  let saveWriteSubscribers = 0;
  let startupWriteWindow = true;
  let pendingPlayWrites: SaveData<unknown>[] | undefined;
  let currentMode = options.mode;
  let requestedLiveMode = options.mode;
  let liveEditing = false;
  let liveQueue = Promise.resolve();
  let modeTransition = Promise.resolve();
  let transitionSequence = 0;
  let transitionPending = false;
  const pendingScenes = new Map<string, { doc: SceneDoc }>();
  let sceneWorkerScheduled = false;
  let nextSceneSendAt = 0;
  let unconfirmedDesign: LiveDesign | undefined;
  let pendingDesignPreview: { payload: LiveDesign } | undefined;
  const liveAllowed = () =>
    typeof options.allowLiveEdit === 'function' ? options.allowLiveEdit() : options.allowLiveEdit === true;
  const requireReplayAvailable = () => {
    if (liveEditing || (transitionPending && requestedLiveMode === 'edit'))
      throw new Error('Replay cannot replace the running game during live edit');
  };
  const usesLiveDesignQueue = () =>
    frame.applyLiveDesign !== undefined &&
    current.manifest?.capabilities.includes('live-edit') === true &&
    (liveAllowed() || liveEditing || requestedLiveMode === 'edit');
  const enqueueLive = (task: () => Promise<void>) => {
    const result = liveQueue.then(async () => {
      if (disposed) throw new Error('game frame is closed');
      await task();
    });
    liveQueue = result.catch(() => undefined);
    return result;
  };
  const reportLiveFailure = () => {
    if (!disposed) options.onLiveEditError?.();
  };
  const deliverSave = (save: SaveData<unknown>) => {
    const migration = (save as { reason?: string }).reason === 'migration';
    if ((startupWriteWindow || (current.startupSaveError && migration)) && saveWriteSubscribers === 0) {
      if (startupWrites.length === 4) startupWrites.shift();
      startupWrites.push(save);
    }
    for (const listener of saveWriteListeners) listener(save);
  };
  const subscribeSave = (callback: (save: SaveData<unknown>) => void) => {
    const listener = (save: SaveData<unknown>) => callback(save);
    saveWriteListeners.add(listener);
    return () => saveWriteListeners.delete(listener);
  };
  const confirmDesign = async (payload: LiveDesign) => {
    if (!liveAllowed() || !frame.applyLiveDesign) throw new Error('live edit is unavailable');
    // A persisted revision can reuse the optimistic document with no patches. Retry any unconfirmed work for it.
    const next =
      !payload.patches.length && unconfirmedDesign && unconfirmedDesign.doc === payload.doc
        ? { ...payload, patches: unconfirmedDesign.patches }
        : payload;
    unconfirmedDesign = next;
    await frame.applyLiveDesign(next);
    unconfirmedDesign = undefined;
  };
  const drainScenes = async () => {
    let rejection: { error: unknown } | undefined;
    for (const [scene, pending] of pendingScenes) {
      if (!liveEditing || !liveAllowed() || !frame.applyScene) throw new Error('live edit mode is unavailable');
      const delay = nextSceneSendAt - Date.now();
      if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
      if (disposed || !liveAllowed()) throw new Error('edit access was revoked');
      if (pendingScenes.get(scene) !== pending) continue;
      nextSceneSendAt = Date.now() + 200;
      try {
        await frame.applyScene(pending.doc);
        if (pendingScenes.get(scene) === pending) pendingScenes.delete(scene);
      } catch (error) {
        // A transport failure can leave every later hook waiting behind this one.
        if (error instanceof BridgeError && (error.code === 'timeout' || error.code === 'closed')) throw error;
        rejection ??= { error };
      }
    }
    if (rejection && pendingScenes.size) throw rejection.error;
  };
  const switchLiveMode = (mode: 'play' | 'edit'): Promise<void> => {
    if (
      !current.manifest?.capabilities.includes('live-edit') ||
      !frame.changeLiveMode ||
      (mode === 'edit' && !liveAllowed())
    )
      return Promise.reject(new Error('live edit is unavailable'));
    if (requestedLiveMode === mode) return transitionPending ? modeTransition : Promise.resolve();
    requestedLiveMode = mode;
    if (mode === 'play') pendingDesignPreview = undefined;
    const sequence = ++transitionSequence;
    transitionPending = true;
    modeTransition = enqueueLive(async () => {
      if (mode === 'play' && liveAllowed()) {
        try {
          await drainScenes();
          if (unconfirmedDesign && liveAllowed()) await confirmDesign(unconfirmedDesign);
        } catch (error) {
          // The game may be waiting for an edit hook that will never settle.
          if (!disposed && error instanceof BridgeError && (error.code === 'timeout' || error.code === 'closed'))
            options.onLiveEditUnrecoverable?.('play');
          throw error;
        }
      }
      if (mode === 'edit' && !liveAllowed()) throw new Error('edit access was revoked');
      // The mode hook can checkpoint before the game acknowledges Play.
      if (mode === 'play' && currentMode === 'edit') pendingPlayWrites = [];
      try {
        await frame.changeLiveMode!(mode);
      } catch (error) {
        pendingPlayWrites = undefined;
        // The game may have changed mode even if its acknowledgement was lost.
        try {
          let restoredMode: 'edit' | 'play' = liveEditing && liveAllowed() ? 'edit' : 'play';
          await frame.changeLiveMode!(restoredMode);
          if (restoredMode === 'edit' && !liveAllowed()) {
            await frame.changeLiveMode!('play');
            restoredMode = 'play';
          }
          if (restoredMode === 'play') {
            liveEditing = false;
            currentMode = 'play';
          }
        } catch {
          if (!disposed) options.onLiveEditUnrecoverable?.();
        }
        throw error;
      }
      if (disposed) throw new Error('game frame is closed');
      if (mode === 'edit' && !liveAllowed()) {
        try {
          await frame.changeLiveMode!('play');
        } catch {
          if (!disposed) options.onLiveEditUnrecoverable?.();
        }
        throw new Error('edit access was revoked');
      }
      liveEditing = mode === 'edit';
      if (!liveEditing) unconfirmedDesign = undefined;
      currentMode = mode;
      const confirmedWrites = pendingPlayWrites;
      pendingPlayWrites = undefined;
      for (const save of confirmedWrites ?? []) deliverSave(save);
    })
      .catch((error: unknown) => {
        if (transitionSequence === sequence) requestedLiveMode = liveEditing ? 'edit' : 'play';
        reportLiveFailure();
        throw error;
      })
      .finally(() => {
        if (transitionSequence === sequence) transitionPending = false;
      });
    return modeTransition;
  };
  let roomMessageSequence = 0;
  const emitRoomMessage = (type: GameToHost['t'], payload: unknown) => {
    roomMessageSequence += 1;
    options.onRoomMessage?.({ v: 1, id: `game-room-${roomMessageSequence}`, t: type, payload });
  };

  const snapshot = (): GameFrameState => ({ ...current, dropped: frame.bridge.dropped + wrongOriginDrops });
  const publish = () => options.onState?.(snapshot());
  const clearLoadStall = () => {
    if (loadStallTimer !== undefined) clearTimeout(loadStallTimer);
    loadStallTimer = undefined;
  };
  const clearFirstFrameTimer = () => {
    if (firstFrameTimer !== undefined) clearTimeout(firstFrameTimer);
    firstFrameTimer = undefined;
  };
  const armFirstFrameTimer = (timeoutMs = 20_000) => {
    clearFirstFrameTimer();
    if (!expectsFirstFrame || current.firstFrame || disposed) return;
    firstFrameTimer = setTimeout(() => {
      if (disposed || current.firstFrame || current.bridgeState === 'error') return;
      clearLoadStall();
      current = { ...current, bridgeState: 'error', error: 'first-frame-stalled', errorCode: 'first-frame-stalled' };
      publish();
    }, timeoutMs);
  };
  const stallLoad = () => {
    if (disposed || loadTerminal || lastLoadProgress === undefined) return;
    loadTerminal = true;
    clearLoadStall();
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
      clearFirstFrameTimer();
      current = { ...current, firstFrame: true };
      publish();
      return;
    }
    if (loadTerminal) return;
    if (event.t === 'load.done') {
      loadObserved = true;
      clearFirstFrameTimer();
      loadTerminal = true;
      clearLoadStall();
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
    clearFirstFrameTimer();
    lastLoadProgress = event.payload;
    clearLoadStall();
    loadStallTimer = setTimeout(stallLoad, 20_000);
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
      (options.preview || options.live || options.draftGrant) &&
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
      ...(options.draftGrant ? { draftGrant: options.draftGrant } : {}),

      build: options.build ?? 'draft',
      ...(options.params === undefined ? {} : { params: options.params }),
      mode: options.mode,
      ...(options.replay ? { replay: options.replay } : {}),
      gateEntryAudio: options.gateEntryAudio,
      ...(options.startupRestore ? { startupHold: true } : {}),
      playerIndex: 0,
      capabilities: [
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
      onReady: (manifest, marks, startupHold) => {
        if (current.bridgeState === 'error') return;
        /* A game built on a newer core than this app: it plays with today's controls; the note rides with any crash. */
        const ignored = unknownControlKeys(manifest.inputs.controls);
        if (ignored.length > 0) {
          console.warn(`game manifest: ignored control keys this app does not know: ${ignored.join(', ')}`);
          breadcrumb(`manifest ignored control keys ${ignored.join(',')}`);
        }
        // The games host forwards the existing game-ready event for legacy builds; new SDKs also send load.frame.
        expectsFirstFrame = true;
        frame.send('design.apply', { rev: options.design.rev, doc: options.design.doc, patches: [] });
        const finish = () => {
          if (disposed) return;
          if (startupHold && (options.resumeAfterStartup?.() ?? true)) frame.send('lifecycle.resume', {});
          current = {
            ...current,
            bridgeState: 'ready',
            manifest,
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
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('save restore timed out')), 10_000);
        });
        let restoring = true;
        const restore = Promise.resolve().then(async () => {
          const save = await options.startupRestore!(manifest);
          if (!restoring || disposed || currentMode !== 'play' || !save) return;
          if (!startupHold) {
            current = { ...current, startupRecoveryUnavailable: true };
            throw new Error('game cannot hold startup');
          }
          await new Promise<void>((resolve, reject) => {
            pendingStartupRestore = { resolve, reject };
            frame.send('save.restore', save);
          });
        });
        void Promise.race([restore, deadline])
          .catch((error: unknown) => {
            if (!disposed) {
              current = {
                ...current,
                startupSaveError: true,
                ...(!startupHold ? { startupRecoveryUnavailable: true } : {}),
              };
              startupWrites.length = 0;
              startupWriteWindow = false;
              options.onStartupRestoreError?.(error);
            }
          })
          .finally(() => {
            restoring = false;
            clearTimeout(timer);
            pendingStartupRestore = undefined;
            finish();
          });
      },
      onLoad: handleLoad,
      onSaveWrite: options.onSaveWrite,
      onEvent: options.onEvent,
      onFault: options.onFault,
      onError: (failure) => {
        /* The game declined an optional command (a camera mode, selection) or an HD-2D edit, and keeps running. */
        if (failure.code === 'unsupported' || failure.code === 'hd2d_rejected') return;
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
        clearLoadStall();
        clearFirstFrameTimer();
        current = { ...current, bridgeState: 'error', error: failure.message, errorCode: failure.code };
        publish();
      },
    });
  } catch (error) {
    entryAudio?.disconnect();
    window.removeEventListener('message', observeOrigin);
    throw error;
  }
  if (options.gateEntryAudio) frame.iframe?.addEventListener('load', onEntryLoad);

  const stopStartupRestore = frame.on('save.restored', () => {
    if (pendingStartupRestore) pendingStartupRestore.resolve();
    pendingStartupRestore = undefined;
  });
  const stopSaveWrites = frame.on('save.write', (save) => {
    if (pendingPlayWrites) {
      if (pendingPlayWrites.length === 4) pendingPlayWrites.shift();
      pendingPlayWrites.push(save);
    } else if (currentMode === 'play') deliverSave(save);
  });
  const settlePlacement = (request: PlacementRequest, result: PlacementResult) => {
    if (request.settled) return;
    request.settled = true;
    clearTimeout(request.timer);
    request.resolve(result);
  };
  const finishPlacement = (result: PlacementResult) => {
    const request = activePlacement;
    if (request === undefined) return;
    activePlacement = undefined;
    settlePlacement(request, result);
    sendNextPlacement();
  };
  const armPlacementTimeout = (request: PlacementRequest) => {
    request.timer = setTimeout(() => {
      if (activePlacement !== request) {
        const index = placementQueue.indexOf(request);
        if (index !== -1) placementQueue.splice(index, 1);
      }
      // Keep the active request reserved until its uncorrelated reply arrives.
      settlePlacement(request, { ok: false, reason: 'Placement validation timed out.' });
    }, request.timeoutMs);
  };
  const sendNextPlacement = () => {
    if (disposed || activePlacement !== undefined) return;
    const request = placementQueue.shift();
    if (request === undefined) return;
    activePlacement = request;
    frame.send('editor.validatePlacement', { prefab: request.prefab, pose: request.pose });
  };
  stopPlacement = frame.on('editor.placement', finishPlacement);
  const stopArenaSceneRetry = frame.on('editor.arenaApplied', ({ phase }) => {
    if (phase === 'close' && liveEditing && requestedLiveMode === 'edit' && pendingScenes.size) {
      void enqueueLive(drainScenes).catch(reportLiveFailure);
    }
  });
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
            const valueIds = new Set(panel.controls);
            if (panel.id === 'arena') {
              for (const action of panel.actions ?? []) valueIds.add(action.id);
            }
            const currentValues = Object.fromEntries(
              Object.entries(values ?? {}).filter(([valueId]) => valueIds.has(valueId)),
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
    captureSave: () => frame.captureSave?.() ?? Promise.reject(new Error('Snapshot capture unavailable')),
    captureReplay: () => frame.captureReplay?.() ?? Promise.resolve(undefined),
    seekReplay: async (replay, targetTick) => {
      requireReplayAvailable();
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
      requireReplayAvailable();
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
        frame.send('lifecycle.resume', {});
      }
    },
    setMode: (mode) => {
      if (mode !== 'play') {
        startupWrites.length = 0;
        startupWriteWindow = false;
      }
      if (
        (liveAllowed() || liveEditing || requestedLiveMode === 'edit') &&
        current.manifest?.capabilities.includes('live-edit') &&
        frame.changeLiveMode
      )
        void switchLiveMode(mode).catch(() => undefined);
      else {
        currentMode = mode;
        frame.setMode(mode);
      }
    },
    setArenaMode: (mode) => frame.setMode(mode),
    switchLiveMode,
    applyScene: (doc) => {
      if (
        requestedLiveMode !== 'edit' ||
        !liveAllowed() ||
        !current.manifest?.capabilities.includes('live-edit') ||
        !frame.applyScene
      )
        return;
      // Coalesce updates to this scene and retain the order of the remaining snapshots.
      pendingScenes.delete(doc.scene);
      pendingScenes.set(doc.scene, { doc });
      if (sceneWorkerScheduled) return;
      sceneWorkerScheduled = true;
      void enqueueLive(drainScenes)
        .catch(reportLiveFailure)
        .finally(() => {
          sceneWorkerScheduled = false;
        });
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
      const payload = { rev, doc, patches: [...patches] };
      pendingDesignPreview = undefined;
      if (usesLiveDesignQueue()) void enqueueLive(() => confirmDesign(payload)).catch(reportLiveFailure);
      else frame.send('design.apply', payload);
    },
    previewDesign: (rev, doc, patches) => {
      const payload = { rev, doc, patches: [...patches] };
      if (!usesLiveDesignQueue()) {
        frame.send('design.apply', payload);
        return;
      }
      if (!liveAllowed() || requestedLiveMode !== 'edit') return;
      if (pendingDesignPreview) {
        pendingDesignPreview.payload = payload;
        return;
      }
      const preview = { payload };
      pendingDesignPreview = preview;
      void enqueueLive(async () => {
        if (pendingDesignPreview !== preview) return;
        pendingDesignPreview = undefined;
        if (liveEditing && liveAllowed()) await frame.applyLiveDesign?.(preview.payload);
      }).catch(reportLiveFailure);
    },
    editorAction: (id) => {
      const send = () => frame.send('editor.action', { id });
      if (
        liveAllowed() &&
        current.manifest?.capabilities.includes('live-edit') &&
        (liveEditing || requestedLiveMode === 'edit')
      )
        void enqueueLive(async () => {
          if (!liveEditing || !liveAllowed()) throw new Error('live edit is unavailable');
          send();
        }).catch(reportLiveFailure);
      else send();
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
        if (disposed) {
          resolve({ ok: false, reason: 'Game closed.' });
          return;
        }
        const request: PlacementRequest = { prefab, pose, timeoutMs, resolve, settled: false };
        // Play also waits for completed gestures that are still queued for validation.
        armPlacementTimeout(request);
        placementQueue.push(request);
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
    resume: () => {
      frame.send('lifecycle.resume', {});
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
    captureStill: (offsetMs, fresh) =>
      disposed || frame.captureStill === undefined ? Promise.resolve(undefined) : frame.captureStill(offsetMs, fresh),
    supportsFreshStill: () => !disposed && frame.bridge.supportsFreshStill === true,
    onSaveWrite: (callback) => {
      startupWriteWindow = false;
      saveWriteSubscribers += 1;
      const stop = subscribeSave(callback);
      for (const save of startupWrites.splice(0)) callback(save);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        saveWriteSubscribers -= 1;
        stop();
      };
    },
    observeSaveWrite: subscribeSave,
    onEvent: (callback) => frame.on('event', ({ kind, payload }) => callback(kind, payload)),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearLoadStall();
      clearFirstFrameTimer();
      saveLoadErrors.clear();
      arenaErrors.clear();
      window.removeEventListener('message', observeOrigin);
      stopStartupRestore();
      stopSaveWrites();
      saveWriteListeners.clear();
      pendingPlayWrites = undefined;
      stopPlacement();
      stopArenaSceneRetry();
      stopHostPause();
      stopPauseRequest();
      stopRunOptions();
      stopBack();
      stopRootRequest();
      stopHd2d();
      stopEditorPanels();
      for (const stop of stopRoomMessages) stop();
      if (activePlacement !== undefined) {
        settlePlacement(activePlacement, { ok: false, reason: 'Game closed.' });
        activePlacement = undefined;
      }
      for (const request of placementQueue.splice(0)) {
        settlePlacement(request, { ok: false, reason: 'Game closed.' });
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
