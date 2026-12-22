import type { Tier } from '@ogm/contracts/assets';
import { SDK_PROTOCOL, type GameToHost, type HostToGame } from '@ogm/contracts/bridge';
import { WASM_THREADS_PARAM } from '@ogm/contracts/browser';
import type { GameManifest, TextEntryOptions } from '@ogm/contracts/game';
import type { ActionFrame, RigInputMapping } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';
import type { OfflineFrameIdentity } from '@ogm/iframe-bridge/offline';

import { navigateAssetFrame } from './asset-navigate.js';
import type { Opening } from './asset-opening.js';
import { hostAudioOutput, type HostAudioOutputOptions } from './audio-output.js';
import type { PortablePad } from './binding.js';
import { createFrameGamepadUpdater, frameCapabilities, frameSystemButton, pointerFrameRect } from './frame-pointer.js';
import { observedInput, wireInput } from './frame-input.js';
import { wireFrameEvents, type ExternalRequest } from './frame-events.js';
import { frameCloser } from './frame-close.js';
import { HostBridge, type HostFailure, type Role } from './bridge.js';
import { HapticsController } from './haptics.js';
import { GamepadPoller, type GamepadSystemButton, type GamepadSystemInput } from './gamepad.js';
import { matchProfile, profileFor } from './input-profile.js';
import { TouchOverlay } from './overlay.js';
import { SettingsController, type Settings } from './settings.js';
import { mountTextEntry } from './text-entry-view.js';
import { ViewportTracker } from './viewport.js';
import { ReplayRecorder, type ReplayRecord } from './replay.js';
import { configureOwnedDataFrame, ownedDataFrameAllowed, type OwnedDataFrameLaunch } from './owned-data.js';
import { navigateFrameAssets, type FrameCdnOptions } from './owned-data-authenticated.js';
import { liveEditFrameControls, type LiveEditFrame } from './live-edit.js';

type HostType = Exclude<HostToGame['t'], 'hello' | 'host.textEntry.result'>;
type GameType = GameToHost['t'];
type HostPayload<T extends HostType> = Extract<HostToGame, { t: T }>['payload'];
type GamePayload<T extends GameType> = Extract<GameToHost, { t: T }>['payload'];
type AudioRelayPayload = Extract<GameToHost, { t: 'audio.relay' }>['payload'];
export type GameLoadEvent =
  | Pick<Extract<GameToHost, { t: 'load.progress' }>, 't' | 'payload'>
  | Pick<Extract<GameToHost, { t: 'load.done' }>, 't' | 'payload'>
  | Pick<Extract<GameToHost, { t: 'load.frame' }>, 't' | 'payload'>;

type GameFrameSource =
  | { gamesOrigin: string; offlineDocument?: never }
  | { gamesOrigin?: never; offlineDocument: (identity: OfflineFrameIdentity) => string };
export type GameFrameOptions = GameFrameSource & { [K in keyof FrameCdnOptions]: FrameCdnOptions[K] } & {
  container: HTMLElement;
  appOrigin?: string;
  assetApiUrl?: (path: string) => string;
  gameId: string;
  buildId: string;
  /** A scoped preview capability, served outside the published-build service worker scope. */
  preview?: boolean;
  live?: boolean;
  liveVersion?: string;
  /** Revocable owner access to a draft build. */
  draftGrant?: string;
  /** Experimental opaque frame with authenticated per-request asset transport. */
  authenticatedAssets?: boolean;
  /** Ticket owning an authenticated preview; buildId must be its immutable preview build ID. */
  previewTicket?: string;
  /** Ticket owning an authenticated live generation; buildId is the generation ID. */
  liveTicket?: string;
  /** Saved snapshot authorizing an authenticated archived build. */
  snapshotId?: string;
  /** Host approval for private files needed by the exact archived, grant-backed build. */
  ownedData?: OwnedDataFrameLaunch;
  build: 'draft' | 'test' | 'published';
  /** Extra query parameters the game reads at boot, such as a review deck's scenario (`speed=slow`). */
  params?: Readonly<Record<string, string>>;
  mode: 'play' | 'edit' | 'test';
  /** Let this game participate in the isolated app document's cross-origin policy. */
  wasmThreads?: boolean;
  /** Hold simulation until the host finishes restoring the saved game. */
  startupHold?: boolean;
  playerIndex: number;
  tier?: Tier;
  capabilities: string[];
  inputMapping?: Partial<RigInputMapping>;
  inputProfile?: InputProfile;
  onSystemButton?: (button: GamepadSystemButton, input: GamepadSystemInput) => void;
  role: () => Role;
  onReady?: (
    manifest: GameManifest,
    marks: [string, number][],
    startupHold?: boolean,
    manualAutoSave?: boolean,
    ...scenes: [sceneLoading?: boolean, sceneTry?: boolean]
  ) => void;
  onSaveWrite?: (payload: { saveSchemaVersion: number; data: unknown }) => void;
  onEvent?: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => void;
  /** Enable a bounded session recording. `seed` must be the host-selected game seed. */
  replay?: { seed: number; maxEntries?: number };
  onLoad?: (event: GameLoadEvent) => void;
  /** The frame's page or runtime arrived, or bytes of the game did: the only signs of life before the game reports. */
  onOpening?: (opening: Opening) => void;
  onSceneStartupProgress?: () => void;
  /** A text prompt may wait for the player while the game is still starting. */
  onTextEntryChange?: (open: boolean) => void;
  onExternalRequest?: (request: ExternalRequest) => void;
  onAudioRelay?: (payload: AudioRelayPayload) => void;
  /** Play the game's sound on this AudioContext instead of inside the frame (#1636, #1668: on iPhone a game frame's own
   * Web Audio cannot start without a tap inside it). The games host's injected audio-output script mirrors the game's
   * audio graph here. */
  audioOutput?: HostAudioOutputOptions;
  gateEntryAudio?: boolean;
  onRawKey?: (code: string, down: boolean) => void;
  onPointerPauseRequest?: () => void;
  onError?: (failure: HostFailure) => void;
  /** The bridge closed the frame after an unrecoverable failure. */
  onFatal?: (failure: HostFailure) => void;
  /** A non-fatal failure inside the game frame (uncaught error, CSP block, failed asset, lost WebGL context). */
  onFault?: (fault: GamePayload<'fault'>) => void;
  readyTimeoutMs?: number;
};

export interface GameFrame extends LiveEditFrame {
  iframe: HTMLIFrameElement;
  bridge: HostBridge;
  gamepads: GamepadPoller;
  inputProfile(): InputProfile;
  overlay: TouchOverlay;
  viewport: ViewportTracker;
  send<T extends HostType>(type: T, payload: HostPayload<T>): void;
  sendTracked<T extends HostType>(type: T, payload: HostPayload<T>): string | undefined;
  request<T extends Extract<HostType, `test.${string}`>>(type: T, payload: HostPayload<T>): Promise<unknown>;
  captureStill(offsetMs: 0 | 5_000 | 10_000): Promise<{ image: string; fallback?: boolean } | undefined>;
  restoreSave?: HostBridge['restoreSave'];
  captureReport(): Promise<string | undefined>;
  captureSave(payload?: HostPayload<'save.capture'>): Promise<HostPayload<'save.restore'>>;
  captureReplay(): Promise<ReplayRecord | undefined>;
  replayInput(frame: ActionFrame): void;
  project(x: number, y: number, prefab?: string): Promise<[number, number, number] | null>;
  pick(x: number, y: number): ReturnType<HostBridge['pick']>;
  loadScene: HostBridge['loadScene'];
  on<T extends GameType>(type: T, callback: (payload: GamePayload<T>, replyTo?: string) => void): () => void;
  setMode(mode: 'play' | 'edit'): void;
  setSettings(settings: Settings): void;
  /** Connect host-owned game audio held by `gateEntryAudio`. */
  releaseAudio(): void;
  dispose(): void;
}

export type HostErrorCode = 'same-origin' | 'invalid-origin' | 'owned-data-build';

export class HostError extends Error {
  constructor(readonly code: HostErrorCode) {
    super(code);
    this.name = 'HostError';
  }
}

function hostedOrigins(gameUrl: string, appUrl: string): { gameOrigin: string; appOrigin: string } {
  let gamesOrigin: URL;
  let appOrigin: URL;
  try {
    gamesOrigin = new URL(gameUrl);
    appOrigin = new URL(appUrl);
  } catch {
    throw new HostError('invalid-origin');
  }
  if (!['http:', 'https:'].includes(gamesOrigin.protocol) || !['http:', 'https:'].includes(appOrigin.protocol)) {
    throw new HostError('invalid-origin');
  }
  if (gamesOrigin.origin === appOrigin.origin) throw new HostError('same-origin');
  return { gameOrigin: gamesOrigin.origin, appOrigin: appOrigin.origin };
}

function hostedSource(options: GameFrameOptions, origin: string, isPreview: boolean, authenticated: boolean): URL {
  const prefix = options.live ? 'l' : isPreview ? 'p' : 'g';
  const suffix = options.live
    ? options.liveVersion
      ? `${encodeURIComponent(options.liveVersion)}/index.html`
      : ''
    : 'index.html';
  const path =
    options.draftGrant && !authenticated
      ? `/d/${encodeURIComponent(options.gameId)}/${encodeURIComponent(options.buildId)}/${encodeURIComponent(options.draftGrant)}/index.html`
      : `/${prefix}/${encodeURIComponent(options.gameId)}/${encodeURIComponent(options.buildId)}/${suffix}`;
  const source = new URL(path, origin);
  /* The host's own parameters are set after, so a scenario can never change the build or the protocol. */
  for (const [key, value] of Object.entries(options.params ?? {})) source.searchParams.set(key, value);
  if (authenticated) {
    for (const key of [...source.searchParams.keys()]) {
      if (key.toLowerCase() === 'draftgrant') source.searchParams.delete(key);
    }
  }
  if (options.wasmThreads) source.searchParams.set(WASM_THREADS_PARAM, '1');
  else source.searchParams.delete(WASM_THREADS_PARAM);
  source.searchParams.set('build', options.build);
  source.searchParams.set('protocol', String(SDK_PROTOCOL));
  source.searchParams.set('frameObserver', '2');
  if (options.replay) {
    if (!Number.isSafeInteger(options.replay.seed) || options.replay.seed < 0 || options.replay.seed > 0xffff_ffff)
      throw new RangeError('replay seed must be an unsigned 32-bit integer');
    source.searchParams.set('seed', String(options.replay.seed));
    source.searchParams.set('replay', '1');
  }
  /* The frame's audio-output script mirrors the game's audio only with this flag, and the port only comes with it. */
  if (options.audioOutput) source.searchParams.set('audioOutput', 'host');
  else source.searchParams.delete('audioOutput');
  if (options.gateEntryAudio) source.searchParams.set('entryAudio', 'hold');
  else source.searchParams.delete('entryAudio');
  return source;
}

export function createGameFrame(options: GameFrameOptions): GameFrame {
  const { ownedData } = options;
  const authenticated = options.authenticatedAssets === true;
  if (!ownedDataFrameAllowed(options, authenticated, ownedData)) throw new HostError('owned-data-build');
  const isPreview = !!(options.preview || options.live || options.draftGrant);
  if (authenticated && options.offlineDocument !== undefined) throw new TypeError('unexpected offline document');
  if (authenticated && options.live && !options.liveTicket) throw new TypeError('missing live ticket');
  if (authenticated && options.preview && !options.previewTicket) throw new TypeError('missing preview ticket');
  if (options.previewTicket && (!authenticated || !options.preview)) throw new TypeError('unexpected preview ticket');
  if (options.liveTicket && (!authenticated || !options.live || options.preview))
    throw new TypeError('unexpected live ticket');
  if (options.snapshotId !== undefined && (!authenticated || options.preview || options.live))
    throw new TypeError('unexpected snapshot');
  if (authenticated && options.live && options.liveVersion && options.liveVersion !== options.buildId)
    throw new TypeError('live generation mismatch');
  const origins = options.offlineDocument
    ? undefined
    : hostedOrigins(options.gamesOrigin, options.appOrigin ?? location.origin);
  const gameOrigin = origins?.gameOrigin ?? 'null';
  const isOpaque = isPreview || authenticated || !origins;
  const wrapper = document.createElement('div');
  Object.assign(wrapper.style, { position: 'relative', width: '100%', height: '100%' });
  const iframe = document.createElement('iframe');
  iframe.title = 'Game';
  iframe.setAttribute(
    'sandbox',
    isOpaque ? 'allow-scripts allow-pointer-lock' : 'allow-scripts allow-same-origin allow-pointer-lock',
  );
  /* WebKit needs a getGamepads wildcard for opaque frames; game fullscreen would cover the host controls. */
  const isolationPermission = options.wasmThreads ? '; cross-origin-isolated *' : '';
  iframe.setAttribute('allow', `autoplay *; fullscreen 'none'; gamepad *${isolationPermission}`);
  iframe.setAttribute('referrerpolicy', 'origin');
  Object.assign(iframe.style, { border: '0', width: '100%', height: '100%', display: 'block' });
  let offlineNonce: string | undefined;
  let stopOwnedData: (() => void) | undefined;
  let navigation: ReturnType<typeof navigateAssetFrame> | undefined;
  let reportAuthenticatedProgress: () => void = () => undefined;
  if (origins) {
    const source = hostedSource(options, gameOrigin, isPreview, authenticated);
    if (authenticated) {
      navigation = navigateFrameAssets(
        iframe,
        options,
        source,
        origins.appOrigin,
        ownedData,
        (opening) => {
          reportAuthenticatedProgress();
          options.onOpening?.(opening);
        },
        () => {
          try {
            options.onError?.({ code: 'owned-data-frame', message: 'The game could not start.' });
          } finally {
            dispose();
          }
        },
      );
    } else if (ownedData) stopOwnedData = configureOwnedDataFrame(iframe, source, origins.appOrigin, ownedData);
    else iframe.src = source.href;
  } else if (options.offlineDocument) {
    offlineNonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const hostOrigin = location.protocol === 'file:' ? 'null' : location.origin;
    iframe.srcdoc = options.offlineDocument({ hostOrigin, nonce: offlineNonce });
  }
  let authenticatedLoads = 0;
  const onAuthenticatedLoad = () => {
    if (++authenticatedLoads <= 2) return;
    try {
      options.onError?.({ code: 'frame-navigation', message: 'The game navigated away.' });
    } finally {
      dispose();
    }
  };
  if (authenticated) iframe.addEventListener('load', onAuthenticatedLoad);
  const audioOutput = options.audioOutput
    ? hostAudioOutput(iframe, { ...options.audioOutput, held: !!options.gateEntryAudio })
    : undefined;
  const layer = document.createElement('div');
  wrapper.append(iframe, layer);
  options.container.append(wrapper);
  let sdkSignalsFrame: boolean | undefined;
  let pendingObservedFrame = false;
  let classicsAcknowledged = false;
  const observeFirstFrame = (event: MessageEvent) => {
    if (
      !iframe.contentWindow ||
      event.source !== iframe.contentWindow ||
      event.origin !== (isOpaque ? 'null' : gameOrigin)
    )
      return;
    if (
      authenticated &&
      !classicsAcknowledged &&
      typeof event.data === 'object' &&
      event.data !== null &&
      event.data.type === 'ogm.asset.classics-ready' &&
      typeof event.data.challenge === 'string' &&
      /^[0-9a-f]{32}$/u.test(event.data.challenge)
    ) {
      classicsAcknowledged = true;
      try {
        audioOutput?.reconnect();
        iframe.contentWindow.postMessage({ type: 'ogm.asset.classics-ack', challenge: event.data.challenge }, '*');
      } catch {
        try {
          options.onError?.({ code: 'frame-bootstrap', message: 'The game could not start.' });
        } finally {
          dispose();
        }
      }
      return;
    }
    if (observedInput(event, overlay)) return;
    if (authenticated && event.data?.type === 'ogm.frame.page') {
      // The browser fetches the runtime next, where nobody sees its bytes: it gets as long as the navigation has.
      bridge.noteAuthenticatedBootProgress(120_000);
      return options.onOpening?.({ runtime: false, loaded: 0, total: 0 });
    }
    if (typeof event.data !== 'object' || event.data === null || event.data.type !== 'ogm.frame.ready.v2') return;
    if (sdkSignalsFrame === undefined) pendingObservedFrame = true;
    else if (!sdkSignalsFrame) firstFrame();
  };
  window.addEventListener('message', observeFirstFrame);

  /* The controls wait for the game's first frame, so they never cover its loading screen. */
  const firstFrame = () => {
    overlay.setLoading(false);
    options.onLoad?.({ t: 'load.frame', payload: {} });
  };
  let disposed = false;
  let closeTextEntry: ((value: string | null) => void) | undefined;
  let textEntryUsed = false;
  let keyframeTimer: ReturnType<typeof setInterval> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (keyframeTimer) clearInterval(keyframeTimer);
    iframe.removeEventListener('load', onAuthenticatedLoad);
    navigation?.dispose();
    window.removeEventListener('message', observeFirstFrame);
    stopOwnedData?.();
    closeTextEntry?.(null);
    audioOutput?.stop();
    gamepads.stop();
    overlay.dispose();
    viewport.dispose();
    closeFrame.close();
  };
  const bridge = new HostBridge({
    iframe,
    origin: gameOrigin,
    ...(isOpaque ? { opaqueOrigin: true } : {}),
    ...(authenticated ? { authenticatedBoot: true } : {}),
    ...(offlineNonce ? { offlineNonce } : {}),
    ...(ownedData ? { ownedData: true } : {}),
    role: options.role,
    readyTimeoutMs: options.readyTimeoutMs,
    onSceneStartupProgress: options.onSceneStartupProgress,
    onFatal: (failure) => {
      dispose();
      options.onFatal?.(failure);
    },
    onTextEntry: (request, reply) => {
      // Text entry is external to action-frame replay. The name or code may enter subsequent game state.
      textEntryUsed = true;
      recorder?.markNonReplayable();
      if (keyframeTimer) clearInterval(keyframeTimer);
      keyframeTimer = undefined;
      openTextEntry(request, reply);
    },
    hello: {
      protocol: SDK_PROTOCOL,
      capabilities: frameCapabilities(options.capabilities),
      mode: options.mode,
      ...(options.startupHold ? { startupHold: true } : {}),
      build: options.build,
      playerIndex: options.playerIndex,
      tier: options.tier,
    },
  });
  const closeFrame = frameCloser(bridge, wrapper);
  reportAuthenticatedProgress = () => bridge.noteAuthenticatedBootProgress();
  const recorder = options.replay
    ? new ReplayRecorder(
        {
          game: options.gameId,
          buildId: options.buildId,
          seed: options.replay.seed,
          mode: options.mode,
          device: { w: 0, h: 0, dpr: 1 },
          replayable: false,
        },
        { w: 0, h: 0, dpr: 1 },
        options.replay.maxEntries,
      )
    : undefined;
  let arenaChanged = false;
  const sendTracked = <T extends HostType>(type: T, payload: HostPayload<T>) => {
    if (type === 'lifecycle.pause') overlay.setPointerPaused(true);
    const id = bridge.sendTracked<HostType>(type, payload);
    if (type === 'lifecycle.resume') overlay.setPointerPaused(false);
    if (id !== undefined && type === 'editor.arena') {
      arenaChanged = true;
      recorder?.markNonReplayable();
    }
    return id;
  };
  let pendingReplayInputs = 0;
  const replayInputWaiters = new Set<() => void>();
  const sendInputFrame = (frame: ActionFrame) => {
    if (recorder) pendingReplayInputs += 1;
    bridge.send('input.frame', frame);
  };
  const waitForReplayInputs = async (): Promise<boolean> => {
    if (!pendingReplayInputs) return true;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        replayInputWaiters.delete(waiter);
        resolve(false);
      }, 2_000);
      const waiter = () => {
        replayInputWaiters.delete(waiter);
        clearTimeout(timer);
        resolve(true);
      };
      replayInputWaiters.add(waiter);
    });
  };
  const recordKeyframe = async () => {
    if (!recorder || textEntryUsed) return;
    try {
      const value = await bridge.request('test.renderGameToText', {});
      if (textEntryUsed) return;
      if (typeof value !== 'object' || value === null || !('tick' in value) || !('state' in value)) return;
      const snapshot = value as {
        tick: unknown;
        state: unknown;
        rngState?: { seed: number; state: number };
      };
      if (typeof snapshot.tick === 'number') recorder.keyframe(snapshot.tick, snapshot.state, snapshot.rngState);
    } catch {
      // Older games without test hooks remain playable; the resulting replay has no usable state keyframe.
    }
  };
  if (isPreview && !authenticated) {
    let loaded = false;
    iframe.addEventListener('load', () => {
      if (!loaded) {
        loaded = true;
        return;
      }
      options.onError?.({ code: 'frame-navigation', message: 'The preview navigated away.' });
      dispose();
    });
  }
  if (navigation) {
    void navigation.connected.then((connected) => {
      if (disposed) return;
      if (connected) return options.onOpening?.({ runtime: true, loaded: 0, total: 0 });
      try {
        options.onError?.({ code: 'frame-bootstrap', message: 'The game could not start.' });
      } finally {
        dispose();
      }
    });
  }
  bridge.onError((failure) => options.onError?.(failure));
  bridge.on('replay.input', ({ frame, applied }) => {
    pendingReplayInputs = Math.max(0, pendingReplayInputs - 1);
    if (applied) recorder?.input(frame);
    if (!pendingReplayInputs) for (const waiter of replayInputWaiters) waiter();
  });

  let presentation: GameManifest['presentation'] | undefined;
  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: {} },
    touch: 'tap',
    playerIndex: options.playerIndex,
    onPointerPauseRequest: options.onPointerPauseRequest,
    pointerRect: () => pointerFrameRect(iframe, presentation),
    onFrame: sendInputFrame,
    onTouchInput: () => gamepads.seedActivity(),
  });
  overlay.setLoading(true);
  let activeProfile = options.inputProfile ?? profileFor('');
  let pointerPad = 0;
  const gamepads = new GamepadPoller({
    onActivity: (at, fresh) => overlay.noteGamepadInput(at, fresh),
    onSystemButton: frameSystemButton(options, overlay, () => pointerPad),
    onConnection: (pads) => {
      pointerPad = pads[0]?.playerIndex ?? 0;
      const next = options.inputProfile ?? profileFor(pads[0]?.id ?? '');
      if (next.id !== activeProfile.id) {
        activeProfile = next;
        updateGamepad(true);
      }
    },
  });
  let controlInputs: GameManifest['inputs'] | undefined;
  let portablePad: PortablePad;
  let legacySelfControls = false;
  let frameMode = options.mode;
  let controlLayout = 'gameplay';
  const updateOverlayEnabled = () => overlay.setEnabled(!closeTextEntry && frameMode === 'play' && !legacySelfControls);

  function openTextEntry(request: TextEntryOptions, reply: (value: string | null) => void): void {
    if (closeTextEntry || disposed) return reply(null);
    const profile = options.inputProfile ?? matchProfile(gamepads.primaryPadId() ?? '');
    const confirm = profile?.confirm ?? (options.tier === 'mini' ? 'east' : 'south');
    const view = mountTextEntry(wrapper, request, (value) => closeTextEntry?.(value), { confirm, gamepads });
    if (!view) return reply(null);
    overlay.setEnabled(false);
    closeTextEntry = (value) => {
      closeTextEntry = undefined;
      view.dispose();
      if (!disposed) updateOverlayEnabled();
      options.onTextEntryChange?.(false);
      reply(value);
    };
    options.onTextEntryChange?.(true);
  }

  const gamepadState = () => [controlInputs, controlLayout, portablePad, activeProfile] as const;
  const updateGamepad = createFrameGamepadUpdater(gamepads, options, gamepadState);
  gamepads.onFrame((frame) => {
    if (!overlay.acceptPointerGamepad(frame, pointerPad)) sendInputFrame(frame);
  });
  const viewport = new ViewportTracker({
    container: options.container,
    send: (value) => {
      recorder?.resize(value);
      bridge.send('viewport', value);
    },
  });
  const haptics = new HapticsController();
  const settings = new SettingsController((value) => bridge.send('settings', value));
  bridge.on('ready', ({ manifest, marks, firstFrameSignal, startupHold, manualAutoSave, sceneLoading, sceneTry }) => {
    closeFrame.ready(manifest.asyncSaves === true);
    if (!textEntryUsed) {
      if (manifest.deterministic && !arenaChanged) recorder?.declareDeterministic();
      void recordKeyframe();
      if (recorder && !keyframeTimer) keyframeTimer = setInterval(() => void recordKeyframe(), 10_000);
    }
    sdkSignalsFrame = firstFrameSignal === true;
    if (!sdkSignalsFrame && pendingObservedFrame) firstFrame();
    const { touch: legacyTouch, ...inputs } = manifest.inputs;
    if (legacyTouch === 'self' && options.build !== 'published') {
      options.onError?.({ code: 'invalid-controls', message: 'Self-drawn controls are not allowed in new builds.' });
      return;
    }
    legacySelfControls = legacyTouch === 'self';
    const normalizedManifest: GameManifest = { ...manifest, inputs };
    presentation = manifest.presentation;
    controlInputs = inputs;
    portablePad = manifest.portable && 'pad' in manifest.portable ? manifest.portable.pad : undefined;
    updateGamepad();
    const sticks = Object.values(inputs.actions).filter((kind) => kind === 'stick').length;
    const touch = options.inputMapping?.touch ?? (sticks > 1 ? 'two-stick' : 'stick');
    /* The SDK can send controls during mount. A reload creates a fresh frame and overlay. */
    overlay.setInputs(inputs, touch);
    updateOverlayEnabled();
    viewport.sendNow();
    settings.resend();
    options.onReady?.(normalizedManifest, marks, startupHold === true, manualAutoSave === true, sceneLoading, sceneTry);
  });
  wireFrameEvents(bridge, haptics, options);
  bridge.on('event', ({ kind, payload }) => {
    if (recorder) recorder.event(recorder.latestTick, kind, payload);
    options.onEvent?.(kind, payload);
  });
  bridge.on('fault', (payload) => options.onFault?.(payload));
  bridge.on('load.progress', (payload) => options.onLoad?.({ t: 'load.progress', payload }));
  bridge.on('load.frame', (payload) => {
    overlay.setLoading(false);
    options.onLoad?.({ t: 'load.frame', payload });
  });
  bridge.on('host.controls', ({ layout, badges, disabled }) => {
    const contextChanged = layout !== controlLayout;
    controlLayout = layout;
    // Send any gamepad cancellation through the overlay that handled the held input.
    updateGamepad(contextChanged);
    overlay.setLayout(layout);
    overlay.setButtonState({ badges, disabled });
  });
  bridge.on('load.done', (payload) => options.onLoad?.({ t: 'load.done', payload }));
  bridge.on('audio.relay', (payload) => options.onAudioRelay?.(payload));
  wireInput(bridge, overlay, options.onRawKey);
  updateGamepad();
  gamepads.setMode(options.mode === 'edit' ? 'edit' : 'play');
  overlay.setEnabled(options.mode === 'play');
  gamepads.start();
  const setFrameMode = (mode: 'play' | 'edit') => {
    frameMode = mode;
    gamepads.setMode(mode);
    if (mode === 'edit') closeTextEntry?.(null);
    updateOverlayEnabled();
  };
  return {
    iframe,
    bridge,
    gamepads,
    inputProfile: () => activeProfile,
    overlay,
    viewport,
    send: (type, payload) => {
      sendTracked(type, payload);
    },
    sendTracked,
    request: bridge.request.bind(bridge) as GameFrame['request'],
    captureStill: bridge.captureStill.bind(bridge),
    restoreSave: bridge.restoreSave.bind(bridge),
    captureReport: bridge.captureReport.bind(bridge),
    captureSave: bridge.captureSave.bind(bridge),
    captureReplay: async () => {
      if (!recorder) return undefined;
      while (pendingReplayInputs) {
        if (!(await waitForReplayInputs())) {
          recorder.markNonReplayable();
          break;
        }
      }
      await recordKeyframe();
      return recorder.capture();
    },
    replayInput: (frame) => {
      sendInputFrame(frame);
    },
    project: bridge.project.bind(bridge),
    pick: bridge.pick.bind(bridge),
    ...liveEditFrameControls(bridge, () => recorder?.markNonReplayable(), setFrameMode),
    on: bridge.on.bind(bridge) as GameFrame['on'],
    setMode: (mode) => {
      if (!bridge.send('mode.set', { mode })) return;
      setFrameMode(mode);
    },
    setSettings: (value) => {
      haptics.setSettings(value);
      settings.set(overlay.applySettings(value));
    },
    releaseAudio: () => audioOutput?.release(),
    dispose,
  };
}
