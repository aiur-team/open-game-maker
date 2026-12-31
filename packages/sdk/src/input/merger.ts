import { MAX_PLAYERS, type ActionFrame, type ActionValue, type RigInputMapping } from '@ogm/contracts/input';

import { KeyboardInput, MAX_PRESS_AGE_MS, type RawKey } from './keyboard.js';
import { PointerInput } from './pointer.js';
import { TouchInput } from './touch.js';

type Source = ActionFrame['source'];
type Actions = Record<string, ActionValue>;

const sourceOrder: Source[] = ['network', 'touch', 'keyboard', 'pointer', 'gamepad'];

export interface InputBridge {
  on?(type: 'input.frame', listener: (frame: ActionFrame) => void): () => void;
  send(type: 'input.rawKey', payload: RawKey): void;
}

export interface InputMergerOptions {
  localPlayerIndex: number;
  mapping: RigInputMapping;
  canvas?: HTMLCanvasElement;
  /** Leave native pointer and touch listeners in control when only keyboard mapping is needed. */
  capturePointer?: boolean;
  captureTouch?: boolean;
  /** Allow an external game to bind Escape when no host pause menu exists. */
  escapeAsAction?: boolean;
  /** Optional fallback for equivalent physical keyboard codes. Exact bindings take precedence. */
  keyboardAlias?: (code: string) => string | undefined;
  bridge?: InputBridge;
  hotkeys?: string[];
  /** Buttons that count once however often they are pressed while a match waits (the manifest's `oncePerWait`). */
  oncePerWait?: readonly string[];
  maxLocalPlayers?: number;
  pointerAim?: (clientX: number, clientY: number) => ActionValue | null;
  mapFrame?: (frame: ActionFrame) => ActionFrame;
}

function active(value: ActionValue | undefined): boolean {
  if (value === undefined) return false;
  return typeof value === 'boolean' ? value : typeof value === 'number' ? value !== 0 : value.x !== 0 || value.y !== 0;
}

function mergeInto(target: Actions, source: Actions): void {
  for (const [action, value] of Object.entries(source)) {
    // An idle device must not cancel another device's active action.
    if (!active(value) && active(target[action])) continue;
    target[action] = structuredClone(value);
  }
}

/** Whether `pending` presses an action exactly as `last` already showed it. */
function repeatsLast(last: Actions | undefined, pending: Actions): boolean {
  return Object.entries(pending).some(
    ([action, value]) => active(value) && JSON.stringify(last?.[action]) === JSON.stringify(value),
  );
}

/** Whether every button of `presses` counts once per wait (`once`) and already waits in the queue. */
function waitsAlready(queue: readonly Actions[], presses: Actions, once: ReadonlySet<string>): boolean {
  const buttons = Object.entries(presses).filter(([, value]) => value === true);
  return (
    buttons.length > 0 &&
    buttons.every(([action]) => once.has(action) && queue.some((queued) => queued[action] === true))
  );
}

function hasActivity(actions: Actions | undefined): boolean {
  return actions !== undefined && Object.values(actions).some(active);
}

/**
 * The one frame of a client that plays one seat of a room, merged from all its devices. The host numbers touch and
 * gamepad input from player 0, and menu taps from before the room gave a seat stay behind under that number. A guest's
 * buttons then played the first seat, on their own client only, and the two games drifted apart (open-games #1528).
 */
export function seatFrame(frames: readonly ActionFrame[], seat: number): ActionFrame | undefined {
  const [first] = frames;
  if (!first) return undefined;
  const actions: Actions = {};
  for (const frame of frames) mergeInto(actions, frame.actions);
  const { source } = frames.find((frame) => hasActivity(frame.actions)) ?? first;
  return { ...first, playerIndex: seat, source, actions };
}

/** A long wait queues at most this many presses per source; more would play on long after the player stopped. */
const MAX_QUEUED_PRESSES = 32;

export class InputMerger {
  dropped = 0;
  private readonly held = new Map<number, Map<Source, Actions>>();
  /** Presses since the last sample, oldest first: a sample takes one, so none merge or vanish while sampling waits. */
  private readonly pendingPresses = new Map<number, Map<Source, Actions[]>>();
  /** Off where a consumer takes every host frame as it comes (an external game): it already sees each press. */
  queuePresses = true;
  private readonly once: ReadonlySet<string>;
  private readonly fresh = new WeakSet<Actions>();
  private readonly born = new WeakMap<Actions, number>();
  private readonly waited = new WeakSet<Actions>();
  /** The actions each player's last sample showed. */
  private readonly lastOut = new Map<number, Actions>();
  private readonly transient = new Map<number, Map<Source, Actions>>();
  private readonly maxLocalPlayers: number;
  private readonly keyboard?: KeyboardInput;
  private readonly pointer?: PointerInput;
  private readonly touch?: TouchInput;
  private readonly cleanupBridge?: () => void;
  private localPlayerIndex: number;
  private localInputHeld: 'all' | 'seat' | undefined;
  private pointerLockEnabled = true;

  constructor(private readonly options: InputMergerOptions) {
    this.maxLocalPlayers = Math.min(MAX_PLAYERS, options.maxLocalPlayers ?? 4);
    this.once = new Set(options.oncePerWait ?? []);
    this.localPlayerIndex = options.localPlayerIndex;
    if (!this.validPlayer(options.localPlayerIndex))
      throw new RangeError('localPlayerIndex is outside the local player count');
    if (options.bridge?.on)
      this.cleanupBridge = options.bridge.on('input.frame', (frame) => this.acceptHostFrame(frame));
    if (options.canvas) {
      this.keyboard = new KeyboardInput(
        options.canvas,
        options.mapping.keyboard,
        // The keyboard keeps its own taps in order (buttons and directions alike), so its presses are not queued here.
        (actions) => this.setHeld(this.localPlayerIndex, 'keyboard', actions, false, this.queuePresses),
        (key) => options.bridge?.send('input.rawKey', key),
        options.hotkeys,
        options.escapeAsAction,
        options.keyboardAlias,
      );
      this.keyboard.oncePerWait = this.once;
      if (options.capturePointer !== false)
        this.pointer = new PointerInput({
          canvas: options.canvas,
          pointerLock: options.mapping.pointerLock,
          buttons: options.mapping.pointer?.buttons,
          setHeld: (actions) => this.setHeld(this.localPlayerIndex, 'pointer', actions),
          emit: (actions) => this.addTransient(this.localPlayerIndex, 'pointer', actions),
          aim: options.pointerAim,
        });
      if (options.captureTouch !== false)
        this.touch = new TouchInput(options.canvas, options.mapping.touch, (actions) =>
          this.addTransient(this.localPlayerIndex, 'touch', actions),
        );
    }
  }

  acceptHostFrame(frame: ActionFrame): void {
    if (!this.validPlayer(frame.playerIndex)) {
      this.dropped += 1;
      return;
    }
    if (frame.cancelPending) {
      this.lastOut.delete(frame.playerIndex);
      this.pendingPresses.get(frame.playerIndex)?.delete(frame.source);
      this.transient.get(frame.playerIndex)?.delete(frame.source);
    }
    const { actions, playerIndex, relativeLook, source } = frame;
    if (source === 'pointer' && relativeLook && typeof actions[relativeLook] === 'object') {
      const { [relativeLook]: motion, ...held } = actions;
      if (!frame.cancelPending && motion)
        this.addTransient(playerIndex, source, { [relativeLook]: motion }, relativeLook);
      this.setHeld(playerIndex, source, held, frame.cancelPending);
    } else this.setHeld(playerIndex, source, actions, frame.cancelPending);
  }

  setKeyboardMapping(mapping: RigInputMapping['keyboard']): void {
    this.pendingPresses.get(this.localPlayerIndex)?.delete('keyboard');
    this.keyboard?.setMapping(mapping);
  }

  inject(frame: ActionFrame): void {
    if (!this.validPlayer(frame.playerIndex)) {
      this.dropped += 1;
      return;
    }
    this.addTransient(frame.playerIndex, frame.source, frame.actions);
  }

  acceptsInjectedFrame(frame: ActionFrame): boolean {
    return this.validPlayer(frame.playerIndex) && !this.isHeld(frame.playerIndex, frame.source);
  }

  clearHostActions(playerIndex: number, source: Source, names: readonly string[]): void {
    for (const state of [this.held, this.transient]) {
      const actions = state.get(playerIndex)?.get(source);
      if (actions) for (const name of names) delete actions[name];
    }
    for (const actions of this.pendingPresses.get(playerIndex)?.get(source) ?? [])
      for (const name of names) delete actions[name];
  }

  discardTransient(): void {
    this.lastOut.clear();
    this.transient.clear();
    this.pendingPresses.clear();
    this.keyboard?.clearPending();
    this.held.clear();
  }

  resetLocalInput(allPlayers = false): void {
    this.pointer?.reset();
    this.keyboard?.reset();
    this.lastOut.clear();
    for (const state of [this.held, this.pendingPresses, this.transient]) {
      for (const [playerIndex, sources] of state) {
        if (!allPlayers && playerIndex !== this.localPlayerIndex) continue;
        for (const source of sources.keys()) if (source !== 'network') sources.delete(source);
        if (sources.size === 0) state.delete(playerIndex);
      }
    }
  }

  setLocalInputHeld(held: boolean, allPlayers = false): void {
    const previouslyHeldAll = this.localInputHeld === 'all';
    this.localInputHeld = held ? (allPlayers ? 'all' : 'seat') : undefined;
    this.pointer?.setPointerLock(this.pointerLockEnabled && this.localInputHeld !== 'all');
    this.resetLocalInput(previouslyHeldAll || allPlayers);
  }

  focus(): void {
    this.options.canvas?.focus({ preventScroll: true });
  }

  setLocalPlayerIndex(playerIndex: number): void {
    if (!this.validPlayer(playerIndex)) throw new RangeError('localPlayerIndex is outside the local player count');
    if (playerIndex === this.localPlayerIndex) return;
    this.pointer?.reset();
    this.keyboard?.clearPending();
    const previousHeld = this.held.get(this.localPlayerIndex);
    previousHeld?.delete('keyboard');
    previousHeld?.delete('pointer');
    this.pendingPresses.get(this.localPlayerIndex)?.delete('keyboard');
    this.pendingPresses.get(this.localPlayerIndex)?.delete('pointer');
    if (this.pendingPresses.get(this.localPlayerIndex)?.size === 0) this.pendingPresses.delete(this.localPlayerIndex);
    if (previousHeld?.size === 0) this.held.delete(this.localPlayerIndex);
    const previousTransient = this.transient.get(this.localPlayerIndex);
    previousTransient?.delete('keyboard');
    previousTransient?.delete('pointer');
    previousTransient?.delete('touch');
    if (previousTransient?.size === 0) this.transient.delete(this.localPlayerIndex);
    this.localPlayerIndex = playerIndex;
  }

  sample(tick: number): ActionFrame[] {
    // Presses older than that are of a freeze long past; whole presses go, never half of one.
    const since = performance.now() - MAX_PRESS_AGE_MS;
    for (const sources of this.pendingPresses.values()) {
      for (const [source, queue] of sources) {
        const kept = queue.filter((presses) => (this.born.get(presses) ?? Infinity) >= since);
        if (kept.length) sources.set(source, kept);
        else sources.delete(source);
      }
    }
    const keyboardTaps = this.keyboard?.sample();
    const keyboardSample = this.localInputHeld ? undefined : keyboardTaps;
    const players = new Set<number>([
      this.localPlayerIndex,
      ...this.held.keys(),
      ...this.transient.keys(),
      ...this.pendingPresses.keys(),
    ]);
    const frames = [...players]
      .sort((left, right) => left - right)
      .map((playerIndex): ActionFrame => {
        const actions: Actions = {};
        let source: Source = 'keyboard';
        let activeSource: Source | undefined;
        let lookSource: Source | undefined;
        for (const candidate of sourceOrder) {
          const held = this.held.get(playerIndex)?.get(candidate);
          const transient = this.transient.get(playerIndex)?.get(candidate);
          // A keyboard sample is its held keys and taps, and may show a key let go that is held again since.
          const sampled = candidate === 'keyboard' && playerIndex === this.localPlayerIndex && keyboardSample;
          if (held && !sampled) mergeInto(actions, held);
          if (sampled) mergeInto(actions, keyboardSample);
          let pending = this.pendingPresses.get(playerIndex)?.get(candidate)?.[0];
          // A fresh press of what the last sample showed waits a sample, shown let go, so it is not one long press.
          if (
            pending &&
            this.queuePresses &&
            candidate !== 'network' &&
            this.fresh.has(pending) &&
            repeatsLast(this.lastOut.get(playerIndex), pending)
          ) {
            for (const action of Object.keys(pending)) delete actions[action];
            this.waited.add(pending);
            pending = undefined;
          }
          if (pending) mergeInto(actions, pending);
          if (transient) mergeInto(actions, transient);
          if (held && active(held.look)) lookSource = candidate;
          if (transient && active(transient.look)) lookSource = candidate;
          if (
            hasActivity(held) ||
            hasActivity(pending) ||
            hasActivity(transient) ||
            (candidate === 'keyboard' && playerIndex === this.localPlayerIndex && hasActivity(keyboardSample))
          )
            activeSource = candidate;
          if (
            (held && Object.keys(held).length > 0) ||
            (pending && Object.keys(pending).length > 0) ||
            (transient && Object.keys(transient).length > 0)
          )
            source = candidate;
        }
        const frame = {
          playerIndex,
          tick,
          source: lookSource ?? activeSource ?? source,
          actions,
        } satisfies ActionFrame;
        this.lastOut.set(playerIndex, structuredClone(actions));
        return this.options.mapFrame?.(frame) ?? frame;
      });
    this.transient.clear();
    for (const [playerIndex, sources] of this.pendingPresses) {
      for (const [source, queue] of sources) {
        if (!this.waited.delete(queue[0]!)) queue.shift();
        if (!queue.length) sources.delete(source);
      }
      if (!sources.size) this.pendingPresses.delete(playerIndex);
    }
    return frames;
  }

  setPointerLock(enabled: boolean): void {
    this.pointerLockEnabled = enabled;
    this.pointer?.setPointerLock(enabled && this.localInputHeld !== 'all');
  }

  setPointerLockHeld(held: boolean): void {
    this.pointer?.setPointerLockHeld(held);
  }

  dispose(): void {
    this.keyboard?.dispose();
    this.pointer?.dispose();
    this.touch?.dispose();
    this.cleanupBridge?.();
    this.held.clear();
    this.pendingPresses.clear();
    this.transient.clear();
  }

  private validPlayer(playerIndex: number): boolean {
    return Number.isInteger(playerIndex) && playerIndex >= 0 && playerIndex < this.maxLocalPlayers;
  }

  private isHeld(playerIndex: number, source: Source): boolean {
    return (
      source !== 'network' &&
      (this.localInputHeld === 'all' || (this.localInputHeld === 'seat' && playerIndex === this.localPlayerIndex))
    );
  }

  private setHeld(playerIndex: number, source: Source, actions: Actions, cancelPending = false, ownTaps = false): void {
    if (this.isHeld(playerIndex, source)) return;
    const bySource = this.held.get(playerIndex) ?? new Map<Source, Actions>();
    const previous = bySource.get(source) ?? {};
    const presses: Actions = {};
    const pushed = this.pendingPresses.get(playerIndex)?.get(source)?.at(-1);
    for (const [action, value] of Object.entries(actions)) {
      if (cancelPending) continue;
      if (value === true && previous[action] !== true) presses[action] = true;
      // A D-pad is a stick action; preserve a direction that begins and ends between fixed steps.
      if (typeof value !== 'object' || !active(value)) continue;
      // A controller's stick moves on while it is held, so only a push that began since the last step counts.
      const began = !active(previous[action]) || pushed?.[action] !== undefined;
      if (source === 'touch' || (source === 'gamepad' && began)) presses[action] = value;
    }
    if (Object.keys(presses).length && !ownTaps) {
      const pending = this.pendingPresses.get(playerIndex) ?? new Map<Source, Actions[]>();
      const queue = pending.get(source) ?? [];
      const last = queue.at(-1);
      // A fresh press is its own, after the ones before it: Left, Rotate, Left, Drop stay in that order. What one poll
      // presses together stays one chord, and a stick still moving updates its newest push.
      const again =
        this.queuePresses && source !== 'pointer' && Object.keys(presses).some((action) => !active(previous[action]));
      if (last && !again) Object.assign(last, presses);
      else if (queue.length < MAX_QUEUED_PRESSES && !waitsAlready(queue, presses, this.once)) {
        queue.push(presses);
        this.born.set(presses, performance.now());
        if (Object.keys(presses).some((action) => !active(previous[action]))) this.fresh.add(presses);
      }
      pending.set(source, queue);
      this.pendingPresses.set(playerIndex, pending);
    }
    bySource.set(source, structuredClone(actions));
    this.held.set(playerIndex, bySource);
  }

  private addTransient(playerIndex: number, source: Source, actions: Actions, relativeLook = 'look'): void {
    if (this.isHeld(playerIndex, source)) return;
    const bySource = this.transient.get(playerIndex) ?? new Map<Source, Actions>();
    const current = bySource.get(source) ?? {};
    for (const [action, value] of Object.entries(actions)) {
      const previous = current[action];
      if (
        source === 'pointer' &&
        action === relativeLook &&
        typeof previous === 'object' &&
        typeof value === 'object'
      ) {
        current[action] = { x: previous.x + value.x, y: previous.y + value.y };
      } else {
        current[action] = structuredClone(value);
      }
    }
    bySource.set(source, current);
    this.transient.set(playerIndex, bySource);
  }
}
