import type { Tier } from '@ogm/contracts/assets';
import { SDK_PROTOCOL, type GameToHost, type HostToGame } from '@ogm/contracts/bridge';
import type { GameManifest } from '@ogm/contracts/game';
import type { ActionFrame, RigInputMapping } from '@ogm/contracts/input';

import { hostAudioOutput, type HostAudioOutputOptions } from './audio-output.js';
import { HostBridge, type HostFailure, type Role } from './bridge.js';
import { HapticsController } from './haptics.js';
import { DEFAULT_GAMEPAD_BUTTONS, GamepadPoller, type GamepadMapping } from './gamepad.js';
import { TouchOverlay } from './overlay.js';
import { SettingsController, type Settings } from './settings.js';
import { ViewportTracker } from './viewport.js';
import { ReplayRecorder, type ReplayRecord } from './replay.js';
import { navigateAssetFrame } from './asset-navigate.js';

type HostType = Exclude<HostToGame['t'], 'hello'>;
type GameType = GameToHost['t'];
type HostPayload<T extends HostType> = Extract<HostToGame, { t: T }>['payload'];
type GamePayload<T extends GameType> = Extract<GameToHost, { t: T }>['payload'];
type AudioRelayPayload = Extract<GameToHost, { t: 'audio.relay' }>['payload'];

export type GameLoadEvent =
  | Pick<Extract<GameToHost, { t: 'load.progress' }>, 't' | 'payload'>
  | Pick<Extract<GameToHost, { t: 'load.done' }>, 't' | 'payload'>
  | Pick<Extract<GameToHost, { t: 'load.frame' }>, 't' | 'payload'>;

export interface GameFrameOptions {
  container: HTMLElement;
  gamesOrigin: string;
  appOrigin?: string;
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
  build: 'draft' | 'test' | 'published';
  /** Extra query parameters the game reads at boot, such as a review deck's scenario (`speed=slow`). */
  params?: Readonly<Record<string, string>>;
  mode: 'play' | 'edit' | 'test';
  /** Hold simulation until the host finishes restoring the saved game. */
  startupHold?: boolean;
  playerIndex: number;
  tier?: Tier;
  capabilities: string[];
  inputMapping?: Partial<RigInputMapping>;
  role: () => Role;
  onReady?: (manifest: GameManifest, marks: [string, number][], startupHold?: boolean) => void;
  onSaveWrite?: (payload: { saveSchemaVersion: number; data: unknown }) => void;
  onEvent?: (kind: 'achievement' | 'analytics' | 'checkpoint', payload: unknown) => void;
  /** Enable a bounded session recording. `seed` must be the host-selected game seed. */
  replay?: { seed: number; maxEntries?: number };
  onLoad?: (event: GameLoadEvent) => void;
  onAudioRelay?: (payload: AudioRelayPayload) => void;
  /** Play the game's sound on this AudioContext instead of inside the frame (#1636, #1668: on iPhone a game frame's own
   * Web Audio cannot start without a tap inside it). The games host's injected audio-output script mirrors the game's
   * audio graph here. */
  audioOutput?: HostAudioOutputOptions;
  gateEntryAudio?: boolean;
  onRawKey?: (code: string, down: boolean) => void;
  onError?: (failure: HostFailure) => void;
  /** A non-fatal failure inside the game frame (uncaught error, CSP block, failed asset, lost WebGL context). */
  onFault?: (fault: GamePayload<'fault'>) => void;
  readyTimeoutMs?: number;
}

export interface GameFrame {
  iframe: HTMLIFrameElement;
  bridge: HostBridge;
  gamepads: GamepadPoller;
  overlay: TouchOverlay;
  viewport: ViewportTracker;
  send<T extends HostType>(type: T, payload: HostPayload<T>): void;
  request<T extends Extract<HostType, `test.${string}`>>(type: T, payload: HostPayload<T>): Promise<unknown>;
  captureStill(offsetMs: 0 | 5_000 | 10_000): Promise<{ image: string; fallback?: boolean } | undefined>;
  restoreSave?(payload: HostPayload<'save.restore'>): Promise<HostPayload<'save.restore'>>;
  captureReport(): Promise<string | undefined>;
  captureSave(): Promise<HostPayload<'save.restore'>>;
  captureReplay(): Promise<ReplayRecord | undefined>;
  replayInput(frame: ActionFrame): void;
  project(x: number, y: number, prefab?: string): Promise<[number, number, number] | null>;
  pick(x: number, y: number): ReturnType<HostBridge['pick']>;
  on<T extends GameType>(type: T, callback: (payload: GamePayload<T>) => void): () => void;
  setMode(mode: 'play' | 'edit'): void;
  setSettings(settings: Settings): void;
  /** Connect host-owned game audio held by `gateEntryAudio`. */
  releaseAudio(): void;
  dispose(): void;
}

export type HostErrorCode = 'same-origin' | 'invalid-origin';

export class HostError extends Error {
  constructor(readonly code: HostErrorCode) {
    super(code);
    this.name = 'HostError';
  }
}

export function createGameFrame(options: GameFrameOptions): GameFrame {
  const isPreview = !!(options.preview || options.live || options.draftGrant);
  const authenticated = options.authenticatedAssets === true;
  if (authenticated && options.live && !options.liveTicket) throw new TypeError('missing live ticket');
  if (authenticated && options.preview && !options.previewTicket) throw new TypeError('missing preview ticket');
  if (options.previewTicket && (!authenticated || !options.preview)) throw new TypeError('unexpected preview ticket');
  if (options.liveTicket && (!authenticated || !options.live || options.preview))
    throw new TypeError('unexpected live ticket');
  if (authenticated && options.live && options.liveVersion && options.liveVersion !== options.buildId)
    throw new TypeError('live generation mismatch');
  const opaqueOrigin = isPreview || authenticated;
  let gamesOrigin: URL;
  let appOrigin: URL;
  try {
    gamesOrigin = new URL(options.gamesOrigin);
    appOrigin = new URL(options.appOrigin ?? location.origin);
  } catch {
    throw new HostError('invalid-origin');
  }
  if (!['http:', 'https:'].includes(gamesOrigin.protocol) || !['http:', 'https:'].includes(appOrigin.protocol)) {
    throw new HostError('invalid-origin');
  }
  if (gamesOrigin.origin === appOrigin.origin) throw new HostError('same-origin');

  const wrapper = document.createElement('div');
  Object.assign(wrapper.style, { position: 'relative', width: '100%', height: '100%' });
  const iframe = document.createElement('iframe');
  iframe.title = 'Game';
  iframe.setAttribute(
    'sandbox',
    opaqueOrigin ? 'allow-scripts allow-pointer-lock' : 'allow-scripts allow-same-origin allow-pointer-lock',
  );
  /* '*', not the default (the src origin): the games host sandboxes /d/, /p/ and /l/ documents by CSP, so they have an
   * opaque origin that matches no listed origin. WebKit then refused getGamepads() inside the frame ("Third-party iframes
   * are not allowed to call getGamepads()", a SecurityError thrown by the game) on every iPhone (2026-11-29). */
  // A game-owned fullscreen element would cover the host menu and its controls.
  iframe.setAttribute('allow', "autoplay *; fullscreen 'none'; gamepad *");
  iframe.setAttribute('referrerpolicy', 'origin');
  Object.assign(iframe.style, { border: '0', width: '100%', height: '100%', display: 'block' });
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
  const source = new URL(path, gamesOrigin.origin);
  /* The host's own parameters are set after, so a scenario can never change the build or the protocol. */
  for (const [key, value] of Object.entries(options.params ?? {})) source.searchParams.set(key, value);
  if (authenticated) {
    for (const key of [...source.searchParams.keys()]) {
      if (key.toLowerCase() === 'draftgrant') source.searchParams.delete(key);
    }
  }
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
  let reportAuthenticatedProgress: () => void = () => undefined;
  const navigation = authenticated
    ? navigateAssetFrame(iframe, {
        gamesOrigin: gamesOrigin.origin,
        gameId: options.gameId,
        buildId: options.buildId,
        params: source.searchParams,
        onProgress: () => reportAuthenticatedProgress(),
        ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
        ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
      })
    : undefined;
  if (!authenticated) iframe.src = source.href;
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
      event.origin !== (opaqueOrigin ? 'null' : gamesOrigin.origin)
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
  let keyframeTimer: ReturnType<typeof setInterval> | undefined;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (keyframeTimer) clearInterval(keyframeTimer);
    iframe.removeEventListener('load', onAuthenticatedLoad);
    navigation?.dispose();
    window.removeEventListener('message', observeFirstFrame);
    audioOutput?.stop();
    gamepads.stop();
    overlay.dispose();
    viewport.dispose();
    bridge.close();
    wrapper.remove();
  };
  const bridge = new HostBridge({
    iframe,
    origin: gamesOrigin.origin,
    ...(opaqueOrigin ? { opaqueOrigin: true } : {}),
    ...(authenticated ? { authenticatedBoot: true } : {}),
    role: options.role,
    readyTimeoutMs: options.readyTimeoutMs,
    onFatal: dispose,
    hello: {
      protocol: SDK_PROTOCOL,
      capabilities: [...new Set([...options.capabilities, 'haptics'])],
      mode: options.mode,
      ...(options.startupHold ? { startupHold: true } : {}),
      build: options.build,
      playerIndex: options.playerIndex,
      tier: options.tier,
    },
  });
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
  const sendBridgeMessage = bridge.send.bind(bridge) as (type: HostType, payload: HostToGame['payload']) => boolean;
  let arenaChanged = false;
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
    if (!recorder) return;
    try {
      const value = await bridge.request('test.renderGameToText', {});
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
      if (connected || disposed) return;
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

  const overlay = new TouchOverlay({
    layer,
    inputs: { actions: {} },
    touch: 'tap',
    playerIndex: options.playerIndex,
    onFrame: (frame) => {
      sendInputFrame(frame);
    },
  });
  overlay.setLoading(true);
  const gamepads = new GamepadPoller({ onActivity: (at) => overlay.noteGamepadInput(at) });
  let controlInputs: GameManifest['inputs'] | undefined;
  let legacySelfControls = false;
  let frameMode = options.mode;
  let controlLayout = 'gameplay';
  const updateGamepad = (contextChanged = false) => {
    if (!controlInputs) return;
    const controls = controlInputs.controls;
    const selected = controls && Object.hasOwn(controls, controlLayout) ? controls[controlLayout] : undefined;
    if (!selected) return gamepads.setMapping(options.inputMapping?.gamepad, controlInputs.actions, contextChanged);
    const actions: GameManifest['inputs']['actions'] = Object.create(null) as GameManifest['inputs']['actions'];
    const sticks =
      selected.layout === 'tap'
        ? []
        : [selected.stick, ...(selected.layout === 'two-stick' ? [selected.secondStick] : [])];
    for (const action of sticks) {
      if (action && controlInputs.actions[action] === 'stick') actions[action] = 'stick';
    }
    /* A floating aim stick's tap action has no on-screen button; a pad still gets a face button for it (#1590). */
    const tap = selected.layout === 'two-stick' ? selected.secondStickTap : undefined;
    const buttons: { action: string; icon?: string }[] = [
      ...selected.buttons,
      ...(tap && !selected.buttons.some((button) => button.action === tap) ? [{ action: tap }] : []),
    ];
    for (const button of buttons) {
      if (controlInputs.actions[button.action] === 'button') actions[button.action] = 'button';
    }
    const explicit = options.inputMapping?.gamepad ?? {};
    const bindings = Object.create(null) as GamepadMapping;
    const used = new Set(buttons.flatMap(({ action }) => (Object.hasOwn(explicit, action) ? [explicit[action]!] : [])));
    for (const { action, icon } of buttons) {
      const preferred = icon === 'confirm' ? 'south' : icon === 'back' ? 'east' : undefined;
      if (!Object.hasOwn(explicit, action) && preferred && !used.has(preferred)) {
        bindings[action] = preferred;
        used.add(preferred);
      }
    }
    for (const { action } of buttons) {
      if (Object.hasOwn(explicit, action) || Object.hasOwn(bindings, action)) continue;
      const available = DEFAULT_GAMEPAD_BUTTONS.find((button) => !used.has(button));
      if (available) {
        bindings[action] = available;
        used.add(available);
      }
    }
    gamepads.setMapping({ ...bindings, ...explicit }, actions, contextChanged);
  };
  gamepads.onFrame(sendInputFrame);
  const viewport = new ViewportTracker({
    container: options.container,
    send: (value) => {
      recorder?.resize(value);
      bridge.send('viewport', value);
    },
  });
  const haptics = new HapticsController();
  const settings = new SettingsController((value) => bridge.send('settings', value));

  bridge.on('ready', ({ manifest, marks, firstFrameSignal, startupHold }) => {
    if (manifest.deterministic && !arenaChanged) recorder?.declareDeterministic();
    void recordKeyframe();
    if (recorder && !keyframeTimer) keyframeTimer = setInterval(() => void recordKeyframe(), 10_000);
    sdkSignalsFrame = firstFrameSignal === true;
    if (!sdkSignalsFrame && pendingObservedFrame) firstFrame();
    const { touch: legacyTouch, ...inputs } = manifest.inputs;
    if (legacyTouch === 'self' && options.build !== 'published') {
      options.onError?.({ code: 'invalid-controls', message: 'Self-drawn controls are not allowed in new builds.' });
      return;
    }
    legacySelfControls = legacyTouch === 'self';
    const normalizedManifest: GameManifest = { ...manifest, inputs };
    controlInputs = inputs;
    updateGamepad();
    const sticks = Object.values(inputs.actions).filter((kind) => kind === 'stick').length;
    const touch = options.inputMapping?.touch ?? (sticks > 1 ? 'two-stick' : 'stick');
    /* The SDK can send controls during mount. A reload creates a fresh frame and overlay. */
    overlay.setInputs(inputs, touch);
    overlay.setEnabled(frameMode === 'play' && !legacySelfControls);
    viewport.sendNow();
    settings.resend();
    options.onReady?.(normalizedManifest, marks, startupHold === true);
  });
  bridge.on('haptics.pulse', ({ pattern }) => haptics.pulse(pattern));
  bridge.on('save.write', (payload) => options.onSaveWrite?.(payload));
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
    overlay.setLayout(layout);
    overlay.setButtonState({ badges, disabled });
    updateGamepad(contextChanged);
  });
  bridge.on('load.done', (payload) => options.onLoad?.({ t: 'load.done', payload }));
  bridge.on('audio.relay', (payload) => options.onAudioRelay?.(payload));
  bridge.on('input.rawKey', ({ code, down }) => {
    overlay.noteKeyboardInput();
    options.onRawKey?.(code, down);
  });
  gamepads.setMode(options.mode === 'edit' ? 'edit' : 'play');
  overlay.setEnabled(options.mode === 'play');
  gamepads.start();

  return {
    iframe,
    bridge,
    gamepads,
    overlay,
    viewport,
    send<T extends HostType>(type: T, payload: HostPayload<T>) {
      if (sendBridgeMessage(type, payload) && type === 'editor.arena') {
        arenaChanged = true;
        recorder?.markNonReplayable();
      }
    },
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
    on: bridge.on.bind(bridge) as GameFrame['on'],
    setMode: (mode) => {
      if (!bridge.send('mode.set', { mode })) return;
      gamepads.setMode(mode);
      frameMode = mode;
      overlay.setEnabled(mode === 'play' && !legacySelfControls);
    },
    setSettings: (value) => {
      haptics.setSettings(value);
      overlay.setTouchSide(value.touchSide ?? 'right');
      settings.set(value);
    },
    releaseAudio: () => audioOutput?.release(),
    dispose,
  };
}
