import type { ActionFrame, ActionValue, GameInstance, GameToHost, GmTestHooks, HostApi } from '@ogm/contracts';

import { hudWhileEditing, type HudWhileEditing } from './hud-away.js';
import { FixedClock, type Clock, type StepListener } from './clock.js';
import { EventRing } from './events.js';
import type { SdkHostApi, SendEnvelope } from './host-api.js';
import { createLiveLoop, type LiveLoop } from './live-loop.js';
import { SeededRng, type Rng } from './rng.js';
import { zeroNetDiagnostics, zeroRenderInfo } from './runtime-render-info.js';
import { createLooks, type LooksStore, type RuntimeLooks } from '../looks/index.js';
import type { LoadSender } from '../assets/cache.js';
import type { RuntimeHooks } from '../test/hooks.js';
import { InputMerger, type InputMergerOptions } from '../input/merger.js';
import { oncePerWaitActions } from '../menu/host-frames.js';
import type { GmNet, NetController, NetDiagnostics, NetPlayer } from '../net/index.js';

export type BuildKind = 'draft' | 'test' | 'published';

declare const __GM_BUILD__: BuildKind | undefined;

export function resolveBuildKind(requested?: BuildKind): BuildKind {
  const compiled = typeof __GM_BUILD__ === 'undefined' ? 'draft' : __GM_BUILD__;
  return compiled === 'published' ? compiled : (requested ?? compiled);
}

export type GameMode = 'play' | 'edit';
export type RenderInfo = ReturnType<GmTestHooks['renderInfo']>;
export type RuntimeRenderInfo = RenderInfo & { net: NetDiagnostics };
type ErrorPayload = Extract<GameToHost, { t: 'error' }>['payload'];
type RuntimeSender = LoadSender & ((type: 'error', payload: ErrorPayload) => void);

export interface Runtime<D, S> {
  readonly instance: GameInstance<D, S>;
  readonly clock: Clock;
  readonly rng: Rng;
  readonly hooks: RuntimeHooks;
  readonly net: GmNet;
  readonly host: HostApi;
  readonly build: BuildKind;
  readonly mode: GameMode;
  readonly localPlayerIndex: number;
  readonly looks: RuntimeLooks;
  /** How fast the editor lets a test run: 0, 0.25, 0.5 or 1. Multiplies what runs on wall time. */
  readonly timeRate: number;
  readonly send: RuntimeSender;
  /** Called once per drawn frame; `alpha` (0 to 1) is how far the clock is into the next fixed step. */
  onFrame(callback: FrameListener): () => void;
  /** Notify frame listeners after an external renderer has drawn. */
  render(dt?: number): void;
  onStep(callback: StepListener): () => void;
  /** Opt into replay and test inputs without forwarding them to live-only input observers. */
  onHostInputConsumed(listener: HostInputListener, options?: { includeInjected?: boolean }): () => void;
  /** Observe physical host input before it is sampled or discarded while paused. */
  onRawHostInput(listener: (frame: ActionFrame) => void): () => void;
  onNet(callback: (type: string, payload: unknown) => void): () => void;
  attachInput(options: RuntimeInputOptions): InputMerger;
  setRenderInfoProvider(provider: () => RenderInfo): void;
  dispose(): void;
}

export type FrameListener = (dt: number, alpha: number) => void;

export type RuntimeInputOptions = Omit<InputMergerOptions, 'bridge' | 'localPlayerIndex'> & {
  localPlayerIndex?: number;
};

type ActionRelease = { source: ActionFrame['source']; value: ActionValue };
type HostInputListener = (frames: ActionFrame[], tick: number, applied: boolean) => void;

export class RuntimeImpl<D, S> implements Runtime<D, S> {
  readonly clock: FixedClock;
  readonly rng: SeededRng;
  hooks!: RuntimeHooks;
  net!: GmNet;
  readonly players: NetPlayer[] = [];
  private currentMode: GameMode;
  private readonly frameListeners = new Set<FrameListener>();
  private readonly stepListeners = new Set<StepListener>();
  private readonly hostInputListeners = new Set<HostInputListener>();
  private readonly inputRecorders = new WeakSet<HostInputListener>();
  private readonly injectedInputListeners = new Set<HostInputListener>();
  private readonly rawInputListeners = new Set<(frame: ActionFrame) => void>();
  private readonly netListeners = new Set<(type: string, payload: unknown) => void>();
  private readonly cleanupCallbacks = new Set<() => void>();
  private renderInfoProvider: () => RenderInfo = zeroRenderInfo;
  private liveLoop: LiveLoop | undefined;
  private inputMerger: InputMerger | undefined;
  private keyboardBindings: Record<string, string> | undefined;
  private defaultKeyboardBindings: Record<string, string> = {};
  private replayingInput = false;
  private localInputHeld: 'all' | 'seat' | undefined;
  private releaseTrackedActions = false;
  private sampleAfterTextEntry = false;
  private readonly localActionReleases = new Map<number, Map<string, ActionRelease>>();
  private currentLocalPlayerIndex = 0;
  private readonly pendingHostFrames: ActionFrame[] = [];
  private readonly localInputPlayers = new Set<number>();
  private readonly pendingLocalReleases = new Map<number, ActionFrame>();
  private netController: NetController | undefined;
  private sender: SendEnvelope | undefined;
  private disposed = false;
  private readonly hud: HudWhileEditing;
  readonly send: RuntimeSender = (type: string, payload: unknown) => {
    if (!this.sender) throw new Error('runtime sender is unavailable');
    this.sender(type, payload);
  };

  constructor(
    readonly instance: GameInstance<D, S>,
    readonly host: SdkHostApi,
    readonly build: BuildKind,
    mode: GameMode,
    readonly events: EventRing,
    private readonly closeBridge: () => void,
    clock = new FixedClock(),
    rng = new SeededRng(),
    readonly looks: LooksStore = createLooks(),
  ) {
    this.clock = clock;
    this.rng = rng;
    this.currentMode = mode;
    this.hud = hudWhileEditing(mode, host.viewport);
    this.cleanupCallbacks.add(() => this.hud.dispose());
    this.cleanupCallbacks.add(
      host.settings.onChange((settings) => {
        if (JSON.stringify(this.keyboardBindings) === JSON.stringify(settings.keyboardBindings)) return;
        this.keyboardBindings = settings.keyboardBindings;
        this.inputMerger?.setKeyboardMapping(this.keyboardBindings ?? this.defaultKeyboardBindings);
      }),
    );
    this.clock.onStep((_dt, frames) => {
      this.collectInput(frames);
      this.netController?.beforeStep(this.clock.tick, frames);
      if (this.netController && !this.netController.stepLocally) return this.netController.handleLocalFrames(frames);
      this.host.dispatchInput(frames);
      for (const listener of this.stepListeners) listener(this.clock.dt, frames);
      this.netController?.afterStep(this.clock.tick);
    });
  }

  get mode(): GameMode {
    return this.currentMode;
  }

  get timeRate(): number {
    return this.clock.rate;
  }

  get localPlayerIndex(): number {
    return this.currentLocalPlayerIndex;
  }

  attachSender(send: SendEnvelope): void {
    this.sender = send;
  }

  attachHooks(hooks: RuntimeHooks): void {
    this.hooks = hooks;
  }

  setMode(mode: GameMode): void {
    this.currentMode = mode;
    this.hud.setMode(mode);
  }

  onFrame(callback: FrameListener): () => void {
    this.frameListeners.add(callback);
    return () => this.frameListeners.delete(callback);
  }

  onStep(callback: StepListener): () => void {
    this.stepListeners.add(callback);
    return () => this.stepListeners.delete(callback);
  }

  onHostInputConsumed(listener: HostInputListener, options?: { includeInjected?: boolean }): () => void {
    this.hostInputListeners.add(listener);
    if (options?.includeInjected) this.injectedInputListeners.add(listener);
    return () => {
      this.hostInputListeners.delete(listener);
      this.injectedInputListeners.delete(listener);
    };
  }

  /** Like `onHostInputConsumed`, for a listener that only records, such as replay capture. */
  recordHostInput(listener: HostInputListener): () => void {
    this.inputRecorders.add(listener);
    return this.onHostInputConsumed(listener);
  }

  onRawHostInput(listener: (frame: ActionFrame) => void): () => void {
    this.rawInputListeners.add(listener);
    return () => this.rawInputListeners.delete(listener);
  }

  onNet(callback: (type: string, payload: unknown) => void): () => void {
    this.netListeners.add(callback);
    return () => this.netListeners.delete(callback);
  }

  attachInput(options: RuntimeInputOptions): InputMerger {
    this.inputMerger?.dispose();
    const merger = new InputMerger({
      oncePerWait: oncePerWaitActions(),
      ...options,
      localPlayerIndex: options.localPlayerIndex ?? this.currentLocalPlayerIndex,
      bridge: {
        send: (_type, payload) => this.host.sendRawKey(payload),
      },
    });
    this.inputMerger = merger;
    merger.setPointerLockHeld(this.clock.isEditHeld);
    this.defaultKeyboardBindings = { ...options.mapping.keyboard };
    if (this.keyboardBindings) merger.setKeyboardMapping(this.keyboardBindings);
    if (this.localInputHeld) merger.setLocalInputHeld(true, this.localInputHeld === 'all');
    return merger;
  }

  acceptHostFrame(frame: ActionFrame): void {
    for (const listener of this.rawInputListeners) listener(frame);
    if (this.clock.paused) return;
    if (
      frame.source !== 'network' &&
      (this.localInputHeld === 'all' ||
        (this.localInputHeld === 'seat' && frame.playerIndex === this.currentLocalPlayerIndex))
    ) {
      for (const listener of this.hostInputListeners) listener([frame], this.clock.tick, false);
      return;
    }
    if (frame.source !== 'network') this.localInputPlayers.add(frame.playerIndex);
    this.pendingHostFrames.push(frame);
  }

  discardPendingInput(): void {
    const discarded = this.pendingHostFrames.splice(0);
    for (const listener of this.hostInputListeners) listener(discarded, this.clock.tick, false);
    this.clock.discardInput();
    this.inputMerger?.discardTransient();
  }

  setEditHeld(held: boolean): void {
    this.clock.setEditHeld(held);
    this.inputMerger?.setPointerLockHeld(held);
  }

  setLocalInputHeld(held: boolean, allPlayers = false): void {
    const wasHeld = this.localInputHeld !== undefined;
    const resetAllPlayers = allPlayers || this.localInputHeld === 'all';
    this.localInputHeld = held ? (allPlayers ? 'all' : 'seat') : undefined;
    this.releaseTrackedActions ||= held && allPlayers && this.localActionReleases.size > 0;
    const discarded: ActionFrame[] = [];
    for (let i = this.pendingHostFrames.length - 1; i >= 0; i--) {
      const frame = this.pendingHostFrames[i]!;
      if (frame.source !== 'network' && (resetAllPlayers || frame.playerIndex === this.currentLocalPlayerIndex)) {
        discarded.unshift(frame);
        this.pendingHostFrames.splice(i, 1);
      }
    }
    if (discarded.length || (held && !wasHeld))
      for (const listener of this.hostInputListeners) listener(discarded, this.clock.tick, false);
    this.inputMerger?.setLocalInputHeld(held, allPlayers);
  }

  private collectInput(frames: ActionFrame[]): ActionFrame[] {
    const hostFrames = this.replayingInput ? undefined : this.pendingHostFrames.splice(0);
    if (hostFrames) for (const listener of this.hostInputListeners) listener(hostFrames, this.clock.tick, true);
    const merger = this.replayingInput ? undefined : this.inputMerger;
    const injected = merger ? frames.filter((frame) => merger.acceptsInjectedFrame(frame)) : frames;
    if (injected.length)
      for (const listener of this.injectedInputListeners) listener([...injected], this.clock.tick, true);
    if (this.inputMerger && hostFrames) {
      // A raw consumer sees presses on arrival, so none may move; a recorder's online replay cannot be played anyway.
      const online = this.netController?.mode === 'per-seat';
      this.inputMerger.queuePresses = [...this.hostInputListeners].every((l) => online && this.inputRecorders.has(l));
      for (const frame of hostFrames) this.inputMerger.acceptHostFrame(frame);
      for (const frame of frames.splice(0)) this.inputMerger.inject(frame);
      frames.push(...this.inputMerger.sample(this.clock.tick));
    } else if (hostFrames) frames.push(...hostFrames);
    if (!this.replayingInput && this.pendingLocalReleases.size) {
      const releases: ActionFrame[] = [];
      for (const release of this.pendingLocalReleases.values()) {
        const localFrame = frames.find((frame) => frame.playerIndex === release.playerIndex);
        if (localFrame) localFrame.actions = { ...release.actions, ...localFrame.actions };
        else releases.push({ ...release, tick: this.clock.tick });
      }
      this.pendingLocalReleases.clear();
      frames.unshift(...releases);
    }
    if (!this.replayingInput) this.prepareTextEntryInput(frames);
    return frames;
  }

  private prepareTextEntryInput(frames: ActionFrame[]): void {
    const sampleForTextEntry = this.localInputHeld === 'all' || this.releaseTrackedActions;
    this.updateLocalActionReleases(frames);
    // Per-seat transport batches every other tick. One extra sample flushes a release recorded on an odd tick.
    if ((sampleForTextEntry || this.sampleAfterTextEntry) && this.netController?.mode === 'per-seat') {
      const playerIndex = this.currentLocalPlayerIndex;
      const localIndex = frames.findIndex((frame) => frame.playerIndex === playerIndex);
      // A host frame carries its poll timestamp. The send cadence uses the fixed-step tick.
      const tick = this.clock.tick;
      const local: ActionFrame = { ...(frames[localIndex] ?? { source: 'keyboard', actions: {} }), playerIndex, tick };
      if (localIndex < 0) frames.push(local);
      else frames[localIndex] = local;
    }
    this.sampleAfterTextEntry = sampleForTextEntry;
  }

  private updateLocalActionReleases(frames: ActionFrame[]): void {
    if (this.releaseTrackedActions) {
      // Network sampling takes the first frame for the local seat. Keep any fresh input in that frame.
      const singleLocalFrame =
        this.inputMerger || this.netController?.mode === 'per-seat' || this.netController?.stepLocally === false;
      const releaseFrames: ActionFrame[] = [];
      for (const [playerIndex, releases] of this.localActionReleases) {
        const mergedIndex = singleLocalFrame ? frames.findIndex((frame) => frame.playerIndex === playerIndex) : -1;
        if (mergedIndex >= 0) {
          const frame = frames[mergedIndex]!;
          const neutral = Object.fromEntries(Array.from(releases, ([action, { value }]) => [action, value]));
          frames[mergedIndex] = { ...frame, actions: { ...neutral, ...frame.actions } };
          continue;
        }
        const bySource = new Map<ActionFrame['source'], Record<string, ActionValue>>();
        for (const [action, { source, value }] of releases) {
          const actions = bySource.get(source) ?? (Object.create(null) as Record<string, ActionValue>);
          actions[action] = value;
          bySource.set(source, actions);
        }
        for (const [source, actions] of bySource)
          releaseFrames.push({ playerIndex, tick: this.clock.tick, source, actions });
      }
      // Deliver releases on a fixed step, before any fresh input from this step.
      frames.unshift(...releaseFrames);
      this.localActionReleases.clear();
      this.releaseTrackedActions = false;
    }
    if (!this.host.textEntry) return;
    for (const { playerIndex, source, actions } of frames) {
      if (source === 'network') continue;
      const releases = this.localActionReleases.get(playerIndex) ?? new Map<string, ActionRelease>();
      for (const [action, value] of Object.entries(actions)) {
        if (typeof value === 'object') {
          if (value.x !== 0 || value.y !== 0) releases.set(action, { source, value: { x: 0, y: 0 } });
          else releases.delete(action);
        } else if (value) {
          releases.set(action, { source, value: typeof value === 'boolean' ? false : 0 });
        } else {
          releases.delete(action);
        }
      }
      if (releases.size) this.localActionReleases.set(playerIndex, releases);
      else this.localActionReleases.delete(playerIndex);
    }
  }

  releaseLocalActions(actions: ActionFrame['actions']): void {
    const players = new Set([this.currentLocalPlayerIndex, ...this.localInputPlayers]);
    this.localInputPlayers.clear();
    const releases = Array.from(players, (playerIndex): ActionFrame => ({
      playerIndex,
      tick: this.clock.tick,
      source: 'keyboard',
      actions: structuredClone(actions),
    }));
    for (const release of releases) {
      this.pendingLocalReleases.set(release.playerIndex, release);
      const tracked = this.localActionReleases.get(release.playerIndex);
      if (!tracked) continue;
      for (const action of Object.keys(actions)) tracked.delete(action);
      if (tracked.size === 0) this.localActionReleases.delete(release.playerIndex);
    }
    this.host.dispatchInput(releases);
  }

  focusLocalInput(): void {
    this.inputMerger?.focus();
  }

  setLocalPlayerIndex(playerIndex: number): void {
    if (playerIndex !== this.currentLocalPlayerIndex) this.localActionReleases.clear();
    this.currentLocalPlayerIndex = playerIndex;
    this.inputMerger?.setLocalPlayerIndex(playerIndex);
  }

  setPlayers(players: ReadonlyArray<NetPlayer>): void {
    this.players.splice(0, this.players.length, ...structuredClone(players));
  }

  installNet(controller: NetController): void {
    this.netController?.dispose();
    this.netController = controller;
    this.net = controller.net;
    this.clock.stepGate = (tick) => controller.canStep(tick);
    this.clock.onHeld = (ms) => controller.whileHeld(ms, () => (this.replayingInput ? [] : this.collectInput([])));
  }

  handleNet(type: string, payload: unknown): void {
    this.netController?.handleMessage(type, payload);
    this.emitNet(type, payload);
  }

  setInputReplay(replaying: boolean): void {
    this.replayingInput = replaying;
  }

  emitNet(type: string, payload: unknown): void {
    for (const listener of this.netListeners) listener(type, payload);
  }

  inject(frame: ActionFrame): void {
    if (this.clock.paused) return;
    this.clock.inject(frame);
  }

  advance(ms: number, render = true): number {
    // A paused clock produces no steps and therefore no render, so the start gate is evaluated before it moves.
    this.netController?.gate();
    const steps = this.clock.advance(ms);
    if (render && steps > 0) this.render();
    return steps;
  }

  render(dt = this.clock.dt): void {
    this.netController?.gate();
    if (!this.clock.paused) this.netController?.render();
    for (const listener of this.frameListeners) listener(dt, this.clock.alpha);
  }

  /** Runs single steps of a clock that stands still, and draws once for all of them. */
  stepHeld(steps: number): void {
    const ran = this.clock.stepHeld(steps);
    if (ran > 0) this.render(ran * this.clock.dt);
  }

  setRenderInfoProvider(provider: () => RenderInfo): void {
    this.renderInfoProvider = provider;
  }

  renderInfo(): RuntimeRenderInfo {
    return {
      ...this.renderInfoProvider(),
      net: { ...(this.netController?.diagnostics ?? zeroNetDiagnostics()) },
    };
  }

  addCleanup(callback: () => void): void {
    this.cleanupCallbacks.add(callback);
  }

  startLiveLoop(): void {
    if (this.disposed || this.liveLoop || typeof requestAnimationFrame !== 'function') return;
    this.liveLoop = createLiveLoop({
      isOnline: () => this.net?.started === true,
      pace: () => (this.netController?.pace ?? 1) * (this.clock.rate || 1),
      isPaused: () => this.clock.paused,
      advance: (ms, mayContinue) => this.clock.advance(ms, mayContinue),
      /* The picture takes the time that passed, and slows with the rules. */
      render: (elapsedMs) => this.render((elapsedMs / 1000) * this.clock.rate),
      onFailed: (message) => {
        if (this.sender) this.send('error', { code: 'runtime_failed', message });
      },
    });
    this.liveLoop.start();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.liveLoop?.stop();
    this.clock.pause();

    let firstFailure: unknown;
    let failed = false;
    const attempt = (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        if (failed) return;
        failed = true;
        firstFailure = error;
      }
    };

    attempt(() => this.instance.dispose());
    attempt(() => this.inputMerger?.dispose());
    this.inputMerger = undefined;
    this.hostInputListeners.clear();
    this.injectedInputListeners.clear();
    this.rawInputListeners.clear();
    this.pendingHostFrames.length = 0;
    attempt(() => this.netController?.dispose());
    this.netController = undefined;
    this.stepListeners.clear();
    for (const cleanup of this.cleanupCallbacks) attempt(cleanup);
    this.cleanupCallbacks.clear();
    attempt(this.closeBridge);
    if (failed) throw firstFailure;
  }
}
