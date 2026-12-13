import type { ActionFrame, ActionValue, GameManifest } from '@ogm/contracts';

export type ExternalInputBinding = (value: ActionValue, playerIndex: number) => void;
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
  /** A declared button action reserved for the host pause menu when available. */
  pauseAction?: string;
  /** Explicit action-to-pad mappings per host control layout. Unlisted actions stay inactive in that layout. */
  gamepad?: Record<string, Record<string, ExternalGamepadBinding>>;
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

export function createExternalInput(
  manifest: GameManifest,
  input: ExternalInput,
  requestPause: (() => void) | undefined,
  localPlayer: () => number,
  isPaused: () => boolean = () => false,
) {
  const actions = manifest.inputs.actions;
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
  const values = new Map<number, Map<string, ActionValue>>();
  const pauseHeld = new Map<ActionFrame['source'], boolean>();
  let pauseRequested = false;
  let pulseTicks = 0;
  let pulsePlayer = 0;
  const endPulse = () => {
    const wasPulsing = pulseTicks > 0;
    pulseTicks = 0;
    if (wasPulsing && input.pauseAction) input.bindings[input.pauseAction]?.(false, pulsePlayer);
  };
  const observePause = (source: ActionFrame['source'], held: boolean, repeat = false) => {
    const wasHeld = pauseHeld.get(source) === true;
    pauseHeld.set(source, held);
    if (!held && ![...pauseHeld.values()].some(Boolean)) pauseRequested = false;
    if (held && !wasHeld && !repeat && !isPaused() && !pauseRequested && requestPause) {
      pauseRequested = true;
      requestPause();
    }
  };
  return {
    accept(frame: ActionFrame): void {
      const previous = values.get(frame.playerIndex) ?? new Map<string, ActionValue>();
      values.set(frame.playerIndex, previous);
      for (const [name, type] of Object.entries(actions)) {
        if (name === input.pauseAction && requestPause) {
          continue;
        }
        const neutral = zero(type);
        const sample = Object.hasOwn(frame.actions, name) ? (frame.actions[name] ?? neutral) : neutral;
        const value = type === 'axis' && typeof sample === 'boolean' ? Number(sample) : sample;
        const binding = input.bindings[name];
        const pointerDelta = name === 'look' && frame.source === 'pointer' && !same(value, neutral);
        if (binding && (pointerDelta || !same(previous.get(name) ?? neutral, value))) {
          previous.set(name, structuredClone(value));
          binding(value, frame.playerIndex);
        }
      }
    },
    observeHost(frame: ActionFrame): void {
      if (frame.playerIndex !== localPlayer() || !input.pauseAction || !requestPause) return;
      if (!Object.hasOwn(frame.actions, input.pauseAction)) return;
      const value = frame.actions[input.pauseAction];
      observePause(frame.source, value === true || (typeof value === 'number' && value > 0.5));
    },
    observeKeyboard(held: boolean, repeat: boolean): void {
      observePause('keyboard', held, repeat);
    },
    step(): void {
      if (pulseTicks && --pulseTicks === 0 && input.pauseAction)
        input.bindings[input.pauseAction]?.(false, pulsePlayer);
    },
    menuResume(): void {
      if (!requestPause || !input.pauseAction) return;
      endPulse();
      pulsePlayer = localPlayer();
      input.bindings[input.pauseAction]?.(true, pulsePlayer);
      pulseTicks = 6;
    },
    release(): void {
      try {
        endPulse();
      } finally {
        values.clear();
        input.release();
      }
    },
  };
}
