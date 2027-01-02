import type { ActionFrame, ActionValue, GameManifest } from '@ogm/contracts';
import type { TouchContact } from '@ogm/contracts/input';
import { createInputRetention } from './input-retention.js';

/** `source` comes only with `passSource`, and not for a change the SDK makes itself. */
export type ExternalInputBinding = (value: ActionValue, playerIndex: number, source?: ActionFrame['source']) => void;
export type ExternalGamepadBinding =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'select'
  | 'start'
  | 'leftStick'
  | 'rightStick'
  | 'dpad'
  | 'leftStickX'
  | 'leftStickY'
  | 'rightStickX'
  | 'rightStickY';

/** Input supplied by an integration, after it has disabled the game's native keyboard and pad readers. */
export interface ExternalInput {
  bindings: Record<string, ExternalInputBinding>;
  /** Disable native keyboard/gamepad readers and hide the game's controller overlay; restore them on disposal. */
  disableNativeReaders(): () => void;
  /** Release any held engine input when the host pauses or the game is disposed. */
  release(): void;
  /** Keep prior action samples until the host sends a neutral sample after a release. */
  retainReleasedUntilNeutral?: boolean;
  /** Override neutral detection for an engine's action deadzone. */
  isNeutral?(action: string, value: ActionValue): boolean | undefined;
  /** A declared button action reserved for the host pause menu when available. */
  pauseAction?: string;
  /** Optional fallback for equivalent keyboard codes; explicit bindings take precedence. */
  keyboardAlias?: (code: string) => string | undefined;
  /** Whether a key press is text the game asked for, so the key must not act for the host too. */
  types?: (event: KeyboardEvent) => boolean;
  /** Tell each binding which device its value came from. Devices used in the same step are merged and share one. */
  passSource?: boolean;
  /** Each finger on the game, when the host sends touch contacts. Call `connectExternalPointer` or use this, not both. */
  receiveTouch?(contact: TouchContact): void;
  /** Explicit action-to-pad mappings per host control layout. Unlisted actions stay inactive in that layout. */
  gamepad?: Record<string, Record<string, ExternalGamepadBinding>>;
}

function bind(input: ExternalInput, name: string, value: ActionValue, player: number, source?: ActionFrame['source']) {
  if (input.passSource) input.bindings[name]?.(value, player, source);
  else input.bindings[name]?.(value, player);
}

function zero(type: GameManifest['inputs']['actions'][string]): ActionValue {
  if (type === 'button') return false;
  if (type === 'axis') return 0;
  return { x: 0, y: 0 };
}

function same(a: ActionValue | undefined, b: ActionValue): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  return a.x === b.x && a.y === b.y;
}

function validateExternalInput(actions: GameManifest['inputs']['actions'], input: ExternalInput): void {
  if (input.pauseAction && (!Object.hasOwn(actions, input.pauseAction) || actions[input.pauseAction] !== 'button'))
    throw new Error('The external pause action must be a declared button');
  for (const action of Object.keys(actions)) {
    if (!Object.hasOwn(input.bindings, action) || typeof input.bindings[action] !== 'function')
      throw new Error(`Missing external input binding for ${action}`);
  }
  for (const action of Object.keys(input.bindings)) {
    if (!Object.hasOwn(actions, action)) throw new Error(`Undeclared external input binding ${action}`);
  }
  const buttons = new Set(['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'select', 'start']);
  const sticks = new Set(['leftStick', 'rightStick', 'dpad']);
  const axes = new Set(['leftStickX', 'leftStickY', 'rightStickX', 'rightStickY']);
  for (const [layout, mapping] of Object.entries(input.gamepad ?? {})) {
    if (!/^[a-z][a-z0-9_-]{0,31}$/u.test(layout)) throw new Error(`Invalid external gamepad layout ${layout}`);
    for (const [action, binding] of Object.entries(mapping)) {
      const kind = Object.hasOwn(actions, action) ? actions[action] : undefined;
      const valid =
        kind === 'button'
          ? buttons.has(binding)
          : kind === 'stick'
            ? sticks.has(binding)
            : kind === 'axis' && (buttons.has(binding) || axes.has(binding));
      if (!valid) throw new Error(`Invalid external gamepad binding ${layout}.${action}`);
      if (
        input.pauseAction &&
        ((action === input.pauseAction && binding !== 'start') || (action !== input.pauseAction && binding === 'start'))
      )
        throw new Error('Physical Start is reserved for the external pause action');
    }
  }
}

function createPointerKeys(names: Set<string>) {
  const keys = new Map<string, string>();
  const touched = new Set<string>();
  const held = (name: string) => [...keys.values()].includes(name);
  return {
    held,
    active: (name: string) => held(name) || touched.has(name),
    finishStep: () => touched.clear(),
    clear() {
      for (const name of keys.values()) touched.add(name);
      keys.clear();
    },
    key(code: string, mapping: string | undefined, down: boolean) {
      if (down) {
        const name = mapping?.replace(/\.(up|down|left|right)$/u, '');
        if (name && names.has(name)) {
          keys.set(code, name);
          touched.add(name);
        }
      } else {
        const name = keys.get(code);
        if (name) touched.add(name);
        keys.delete(code);
      }
    },
  };
}

function setPointerNames(manifest: GameManifest, layout: string, names: Set<string>, positions: Set<string>) {
  positions.clear();
  names.clear();
  const controls = manifest.inputs.controls?.[layout]?.pointer;
  if (controls) {
    positions.add(controls.position);
    names.add(controls.position);
    for (const name of Object.values(controls)) names.add(name);
  }
}

function createPointerInput(
  manifest: GameManifest,
  input: ExternalInput,
  localPlayer: () => number,
  values: Map<number, Map<string, ActionValue>>,
  requestPause: (() => void) | undefined,
  isActive: () => boolean,
) {
  const controls = Object.values(manifest.inputs.controls ?? {}).flatMap((set) => (set.pointer ? [set.pointer] : []));
  const allNames = new Set(controls.flatMap((set) => Object.values(set)));
  const positions = new Set<string>();
  const names = new Set<string>();
  const keys = createPointerKeys(allNames);
  let source: ActionFrame['source'] | undefined;
  let player: number | undefined;
  let layout: string | undefined;
  let generation = 0;
  const apply = (name: string, value: ActionValue, playerIndex: number, from?: ActionFrame['source']) => {
    if (!isActive()) return;
    const type = manifest.inputs.actions[name];
    if (!type || !input.bindings[name] || (name === input.pauseAction && requestPause)) return;
    const previous = values.get(playerIndex) ?? new Map<string, ActionValue>();
    values.set(playerIndex, previous);
    const normalized = type === 'axis' && typeof value === 'boolean' ? Number(value) : value;
    if ((!positions.has(name) || previous.has(name)) && same(previous.get(name) ?? zero(type), normalized)) return;
    previous.set(name, structuredClone(normalized));
    bind(input, name, normalized, playerIndex, from);
  };
  const cancel = (preserveKeys = false) => {
    const index = player ?? localPlayer();
    const from = source;
    source = undefined;
    player = undefined;
    for (const name of [...names]) {
      const type = manifest.inputs.actions[name];
      if (!type || positions.has(name)) continue;
      apply(name, preserveKeys && type === 'button' && keys.held(name) ? true : zero(type), index, from);
    }
  };
  const applyLayout = (next: string) => {
    const revision = ++generation;
    cancel(true);
    if (generation !== revision) return;
    for (const position of positions) values.get(localPlayer())?.delete(position);
    setPointerNames(manifest, next, names, positions);
    layout = next;
  };
  return {
    names,
    positions,
    version: () => generation,
    activeKey: keys.active,
    finishStep: keys.finishStep,
    clearKeys: keys.clear,
    cancel,
    reset() {
      keys.clear();
      source = undefined;
      player = undefined;
    },
    key: keys.key,
    accept(frame: ActionFrame): boolean {
      if (!names.size || frame.source === 'network' || frame.playerIndex !== localPlayer()) return false;
      if (frame.cancelPending) {
        cancel(true);
        return true;
      }
      if (![...names].some((name) => Object.hasOwn(frame.actions, name))) return false;
      const revision = generation;
      if (source !== undefined && (source !== frame.source || player !== frame.playerIndex)) cancel(true);
      if (!isActive() || generation !== revision) return true;
      source = frame.source;
      player = frame.playerIndex;
      for (const name of [...names]) {
        if (generation !== revision) break;
        if (!Object.hasOwn(frame.actions, name)) continue;
        const value = frame.actions[name]!;
        apply(name, typeof value === 'boolean' && keys.held(name) ? true : value, frame.playerIndex, frame.source);
      }
      return true;
    },
    setLayout(next: string) {
      if (layout === next) return;
      const retired =
        source !== undefined && player !== undefined
          ? {
              playerIndex: player,
              source,
              names: [...names].filter((name) => source !== 'keyboard' || !keys.held(name)),
            }
          : undefined;
      applyLayout(next);
      return retired;
    },
  };
}

function createPauseObserver(requestPause: (() => void) | undefined, isPaused: () => boolean) {
  const pauseHeld = new Map<ActionFrame['source'], boolean>();
  let pauseRequested = false;
  return (source: ActionFrame['source'], held: boolean, repeat = false) => {
    const wasHeld = pauseHeld.get(source) === true;
    pauseHeld.set(source, held);
    if (!held && ![...pauseHeld.values()].some(Boolean)) pauseRequested = false;
    if (held && !wasHeld && !repeat && !isPaused() && !pauseRequested && requestPause) {
      pauseRequested = true;
      requestPause();
    }
  };
}

function inputObservers(
  input: ExternalInput,
  retention: ReturnType<typeof createInputRetention>,
  requestPause: (() => void) | undefined,
  localPlayer: () => number,
  isPaused: () => boolean,
) {
  const observePause = createPauseObserver(requestPause, isPaused);
  return {
    observeHost(frame: ActionFrame): void {
      retention.observeHost(frame);
      if (frame.playerIndex !== localPlayer() || !input.pauseAction || !requestPause) return;
      if (!Object.hasOwn(frame.actions, input.pauseAction)) return;
      const value = frame.actions[input.pauseAction];
      observePause(frame.source, value === true || (typeof value === 'number' && value > 0.5));
    },
    observeKeyboard(held: boolean, repeat: boolean): void {
      observePause('keyboard', held, repeat);
    },
  };
}

function createMenuPulse(input: ExternalInput, localPlayer: () => number, requestPause: (() => void) | undefined) {
  let ticks = 0;
  let player = 0;
  const end = () => {
    const wasPulsing = ticks > 0;
    ticks = 0;
    if (wasPulsing && input.pauseAction) input.bindings[input.pauseAction]?.(false, player);
  };
  return {
    end,
    step() {
      if (ticks && --ticks === 0 && input.pauseAction) input.bindings[input.pauseAction]?.(false, player);
    },
    resume() {
      if (!requestPause || !input.pauseAction) return;
      end();
      player = localPlayer();
      input.bindings[input.pauseAction]?.(true, player);
      ticks = 6;
    },
  };
}

export function createExternalInput(
  manifest: GameManifest,
  input: ExternalInput,
  requestPause: (() => void) | undefined,
  localPlayer: () => number,
  isPaused: () => boolean = () => false,
  isActive: () => boolean = () => true,
) {
  const actions = manifest.inputs.actions;
  validateExternalInput(actions, input);
  const values = new Map<number, Map<string, ActionValue>>();
  const retention = createInputRetention({ actions, input, values, localPlayer, isPaused, zero, same });
  const pointer = createPointerInput(manifest, input, localPlayer, values, requestPause, isActive);
  pointer.setLayout('gameplay');
  const observers = inputObservers(input, retention, requestPause, localPlayer, isPaused);
  const pulse = createMenuPulse(input, localPlayer, requestPause);
  return {
    accept(frame: ActionFrame, orderedPointer = false, retiredNames?: ReadonlySet<string>): void {
      const previous = values.get(frame.playerIndex) ?? new Map<string, ActionValue>();
      values.set(frame.playerIndex, previous);
      const entries = Object.entries(actions).sort(
        ([left], [right]) => Number(pointer.positions.has(right)) - Number(pointer.positions.has(left)),
      );
      const revision = pointer.version();
      for (const [name, type] of entries) {
        if (!isActive() || pointer.version() !== revision) break;
        if (name === input.pauseAction && requestPause) {
          continue;
        }
        if (retiredNames?.has(name) && !pointer.activeKey(name)) continue;
        if (pointer.names.has(name)) {
          if (frame.playerIndex === localPlayer() && orderedPointer && !pointer.activeKey(name)) continue;
          if (frame.playerIndex === localPlayer() && pointer.positions.has(name) && !Object.hasOwn(frame.actions, name))
            continue;
        }
        const neutral = zero(type);
        const sample = Object.hasOwn(frame.actions, name) ? (frame.actions[name] ?? neutral) : neutral;
        const normalized =
          type === 'axis' && typeof sample === 'boolean'
            ? Number(sample)
            : input.retainReleasedUntilNeutral && type === 'button' && typeof sample === 'number'
              ? sample > 0.5
              : sample;
        const value = input.isNeutral?.(name, normalized) === true ? neutral : normalized;
        if (
          input.retainReleasedUntilNeutral &&
          same(value, neutral) &&
          retention.holdsReleased(frame.playerIndex, name)
        )
          continue;
        if (same(value, neutral)) retention.clearReleased(frame.playerIndex, name);
        const bound = input.bindings[name] !== undefined;
        const pointerDelta = name === 'look' && frame.source === 'pointer' && !same(value, neutral);
        const firstPosition = pointer.positions.has(name) && Object.hasOwn(frame.actions, name) && !previous.has(name);
        if (bound && (pointerDelta || firstPosition || !same(previous.get(name) ?? neutral, value))) {
          previous.set(name, structuredClone(value));
          bind(input, name, value, frame.playerIndex, frame.source);
        }
      }
    },
    acceptPointer: pointer.accept,
    cancelPointer(): void {
      pointer.clearKeys();
      pointer.cancel();
    },
    observePointerKey: pointer.key,
    clearPointerKeys: pointer.clearKeys,
    finishPointerStep: pointer.finishStep,
    isPointerKeyActive: pointer.activeKey,
    setPointerLayout: pointer.setLayout,
    ...observers,
    observeKeyboardAction: retention.observeKeyboardAction,
    rearmKeyboardAction: retention.rearmKeyboardAction,
    resumeNeutral: retention.resumeNeutral,
    step: pulse.step,
    menuResume: pulse.resume,
    release(): void {
      try {
        pulse.end();
      } finally {
        retention.retainReleased();
        if (!input.retainReleasedUntilNeutral) values.clear();
        pointer.reset();
        input.release();
      }
    },
  };
}
