import type { GameManifest } from '@ogm/contracts/game';
import { HOST_BUTTONS, MAX_PLAYERS, type ActionFrame, type ActionValue, type HostBinding } from '@ogm/contracts/input';

import type { StandardPad } from './input-profile.js';

export type { StandardPad } from './input-profile.js';

export {
  HOST_BUTTONS,
  hostBindingSchema,
  hostButtonSchema,
  type HostBinding,
  type HostButton,
} from '@ogm/contracts/input';

export type GamepadMapping = Record<string, HostBinding>;
export type ActionKinds = GameManifest['inputs']['actions'];
export type PadSnapshot = {
  playerIndex: number;
  deviceIndex: number;
  buttons: number[];
  axes: number[];
  timestamp: number;
};

type FrameCallback = (frame: ActionFrame) => void;
type SnapshotCallback = (snapshot: PadSnapshot) => void;

export interface GamepadPollerOptions {
  getGamepads?: () => readonly (StandardPad | null)[];
  raf?: (callback: FrameRequestCallback) => number;
  cancelRaf?: (handle: number) => void;
  now?: () => number;
  onActivity?: (at: number) => void;
}

export const DEFAULT_GAMEPAD_BUTTONS = ['south', 'west', 'east', 'north', 'l1', 'r1'] as const;

const DPAD_BUTTONS = {
  up: HOST_BUTTONS.indexOf('up'),
  down: HOST_BUTTONS.indexOf('down'),
  left: HOST_BUTTONS.indexOf('left'),
  right: HOST_BUTTONS.indexOf('right'),
};
type DpadDirection = keyof typeof DPAD_BUTTONS;
const DPAD_DIRECTIONS = Object.keys(DPAD_BUTTONS) as DpadDirection[];

// Track each physical axis so a horizontal-only binding can recover independently.
const STICK_AXES = { leftStick: 0, leftStickY: 1, rightStick: 2, rightStickY: 3 } as const;
type StickAxis = keyof typeof STICK_AXES;
type PhysicalBinding = Exclude<HostBinding, 'dpad'> | StickAxis;
const PHYSICAL_BINDINGS: PhysicalBinding[] = [...(Object.keys(STICK_AXES) as StickAxis[]), ...HOST_BUTTONS];
const EXTERNAL_STICK_AXES = {
  leftStickX: 'leftStick',
  leftStickY: 'leftStickY',
  rightStickX: 'rightStick',
  rightStickY: 'rightStickY',
} as const satisfies Record<string, StickAxis>;
type ExternalStickAxis = keyof typeof EXTERNAL_STICK_AXES;
type FrameGamepadBinding = HostBinding | ExternalStickAxis;
export type FrameGamepadMapping = Record<string, FrameGamepadBinding>;

export function isExternalStickAxis(binding: string): binding is ExternalStickAxis {
  return Object.hasOwn(EXTERNAL_STICK_AXES, binding);
}

export function defaultGamepadMapping(actions: ActionKinds): GamepadMapping {
  const mapping: GamepadMapping = Object.create(null) as GamepadMapping;
  const sticks = ['leftStick', 'rightStick'] as const;
  const buttons = DEFAULT_GAMEPAD_BUTTONS;
  let stick = 0;
  let button = 0;
  for (const [action, kind] of Object.entries(actions)) {
    if (kind === 'stick') mapping[action] = sticks[Math.min(stick++, sticks.length - 1)]!;
    else if (kind === 'button') mapping[action] = buttons[Math.min(button++, buttons.length - 1)]!;
  }
  return mapping;
}

export class GamepadPoller {
  lastInputAt = -Infinity;

  private readonly frameCallbacks = new Set<FrameCallback>();
  private readonly snapshotCallbacks = new Set<SnapshotCallback>();
  private readonly claims = new Map<number, number>();
  private readonly blocked = new Map<number, Set<PhysicalBinding>>();
  private readonly previous = new Map<number, { actions: Record<string, ActionValue>; sentAt: number }>();
  private readonly getGamepads: () => readonly (StandardPad | null)[];
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly now: () => number;
  private mapping: FrameGamepadMapping = {};
  private actions: ActionKinds = {};
  private mode: 'play' | 'edit' = 'play';
  private rafHandle: number | undefined;

  constructor(private readonly options: GamepadPollerOptions = {}) {
    this.getGamepads = options.getGamepads ?? (() => navigator.getGamepads?.() ?? []);
    this.raf = options.raf ?? window.requestAnimationFrame.bind(window);
    this.cancelRaf = options.cancelRaf ?? window.cancelAnimationFrame.bind(window);
    this.now = options.now ?? (() => performance.now());
  }

  setMapping(mapping: FrameGamepadMapping | undefined, actions: ActionKinds, contextChanged = false): void {
    const nextMapping = { ...defaultGamepadMapping(actions), ...mapping };
    if (
      !contextChanged &&
      JSON.stringify(this.actions) === JSON.stringify(actions) &&
      JSON.stringify(this.mapping) === JSON.stringify(nextMapping)
    )
      return;
    if (contextChanged || this.claims.size > 0) {
      // A layout can change between polls. Sample each direction at the transition.
      for (const pad of this.getGamepads()) {
        if (pad?.connected && (contextChanged || this.claims.has(pad.index))) this.updateDpadBlocks(pad);
      }
    }
    this.releasePrevious();
    this.actions = actions;
    this.mapping = nextMapping;
  }

  /** Release the previous context before a physical button can acquire a new meaning. */
  private releasePrevious(): void {
    for (const [deviceIndex, playerIndex] of this.claims) {
      const previous = this.previous.get(playerIndex);
      if (!previous) continue;
      const neutral = this.neutralActions(previous.actions);
      const blocked = this.blocked.get(deviceIndex) ?? new Set<PhysicalBinding>();
      for (const [action, value] of Object.entries(previous.actions)) {
        const binding = this.mapping[action];
        if (!binding || binding === 'dpad' || Object.hasOwn(DPAD_BUTTONS, binding)) continue;
        if ((binding === 'leftStick' || binding === 'rightStick') && typeof value === 'object') {
          if (value.x !== 0) blocked.add(binding);
          if (value.y !== 0) blocked.add(`${binding}Y`);
        } else if (this.active(value))
          blocked.add(isExternalStickAxis(binding) ? EXTERNAL_STICK_AXES[binding] : binding);
      }
      if (blocked.size) this.blocked.set(deviceIndex, blocked);
      if (this.mode === 'play') {
        const frame: ActionFrame = {
          playerIndex,
          tick: Math.max(0, Math.floor(this.now())),
          source: 'gamepad',
          cancelPending: true,
          actions: neutral,
        };
        for (const callback of this.frameCallbacks) callback(frame);
      }
    }
    this.previous.clear();
  }

  setMode(mode: 'play' | 'edit'): void {
    if (mode === this.mode) return;
    if (this.mode === 'play') this.releasePrevious();
    else {
      // The game can publish a new layout after Play, so sample even unmapped and unclaimed controls.
      for (const pad of this.getGamepads()) {
        if (!pad?.connected) continue;
        this.releaseInactiveBindings(pad);
        if (!this.claims.has(pad.index)) {
          const held = Object.entries(this.actions).some(([action, kind]) => {
            const binding = this.mapping[action];
            return binding && this.mappedBindingActive(pad, binding, kind);
          });
          if (held || this.anyButtonPressed(pad)) this.claim(pad.index);
        }
        const blocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
        for (const binding of PHYSICAL_BINDINGS) {
          if (this.bindingActive(pad, binding)) blocked.add(binding);
        }
        if (blocked.size) this.blocked.set(pad.index, blocked);
      }
    }
    this.mode = mode;
  }

  onFrame(callback: FrameCallback): () => void {
    this.frameCallbacks.add(callback);
    return () => this.frameCallbacks.delete(callback);
  }

  onPadSnapshot(callback: SnapshotCallback): () => void {
    this.snapshotCallbacks.add(callback);
    return () => this.snapshotCallbacks.delete(callback);
  }

  start(): void {
    if (this.rafHandle !== undefined) return;
    const loop = () => {
      this.poll();
      this.rafHandle = this.raf(loop);
    };
    this.rafHandle = this.raf(loop);
    document.addEventListener('visibilitychange', this.rescanVisible);
    document.addEventListener('resume', this.rescanVisible);
    window.addEventListener('pageshow', this.onPageShow);
  }

  stop(): void {
    if (this.rafHandle === undefined) return;
    this.cancelRaf(this.rafHandle);
    this.rafHandle = undefined;
    document.removeEventListener('visibilitychange', this.rescanVisible);
    document.removeEventListener('resume', this.rescanVisible);
    window.removeEventListener('pageshow', this.onPageShow);
  }

  private readonly rescanVisible = (): void => {
    if (document.visibilityState === 'visible') this.poll();
  };

  private readonly onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) this.rescanVisible();
  };

  poll(at = this.now()): void {
    const pads = Array.from(this.getGamepads());
    const connected = new Set(pads.filter((pad) => pad?.connected).map((pad) => pad!.index));
    for (const deviceIndex of this.blocked.keys()) {
      if (!connected.has(deviceIndex)) this.blocked.delete(deviceIndex);
    }
    for (const [deviceIndex, playerIndex] of this.claims) {
      if (connected.has(deviceIndex)) continue;
      const previous = this.previous.get(playerIndex);
      if (this.mode === 'play' && previous) {
        const actions = this.neutralActions(previous.actions);
        if (!this.sameActions(previous.actions, actions)) {
          const frame: ActionFrame = { playerIndex, tick: Math.max(0, Math.floor(at)), source: 'gamepad', actions };
          for (const callback of this.frameCallbacks) callback(frame);
        }
      }
      this.claims.delete(deviceIndex);
      this.previous.delete(playerIndex);
    }
    for (const pad of pads) {
      if (!pad?.connected) continue;
      this.releaseInactiveBindings(pad);
      if (!this.claims.has(pad.index) && this.anyButtonPressed(pad)) this.claim(pad.index);
      const playerIndex = this.claims.get(pad.index);
      if (playerIndex === undefined) continue;
      const snapshot = this.snapshot(pad, playerIndex);
      if (this.anyButtonPressed(pad) || pad.axes.some((value) => Math.abs(value) > 0.15)) {
        this.lastInputAt = at;
        this.options.onActivity?.(at);
      }
      if (this.mode === 'edit') {
        for (const callback of this.snapshotCallbacks) callback(snapshot);
        continue;
      }
      const actions = this.mapActions(pad);
      const previous = this.previous.get(playerIndex);
      if (previous && this.sameActions(previous.actions, actions) && at - previous.sentAt < 250) continue;
      this.previous.set(playerIndex, { actions, sentAt: at });
      const frame: ActionFrame = { playerIndex, tick: Math.max(0, Math.floor(at)), source: 'gamepad', actions };
      for (const callback of this.frameCallbacks) callback(frame);
    }
  }

  private claim(deviceIndex: number): void {
    const used = new Set(this.claims.values());
    for (let playerIndex = 0; playerIndex < MAX_PLAYERS; playerIndex += 1) {
      if (!used.has(playerIndex)) {
        this.claims.set(deviceIndex, playerIndex);
        return;
      }
    }
  }

  private mapActions(pad: StandardPad): Record<string, ActionValue> {
    const values: Record<string, ActionValue> = Object.create(null) as Record<string, ActionValue>;
    const blocked = this.blocked.get(pad.index);
    for (const [action, kind] of Object.entries(this.actions)) {
      const binding = this.mapping[action];
      if (!binding) continue;
      const value = this.readBinding(pad, binding, kind, blocked);
      const blockedVertical =
        (binding === 'leftStick' || binding === 'rightStick') && kind !== 'axis' && blocked?.has(`${binding}Y`);
      const physical = isExternalStickAxis(binding) ? EXTERNAL_STICK_AXES[binding] : binding;
      if (blockedVertical || (physical !== 'dpad' && blocked?.has(physical))) {
        values[action] = this.neutralActions({ [action]: value })[action]!;
      } else values[action] = value;
    }
    return values;
  }

  private releaseInactiveBindings(pad: StandardPad): void {
    const blocked = this.blocked.get(pad.index);
    if (!blocked) return;
    for (const binding of blocked) {
      if (!this.bindingActive(pad, binding)) blocked.delete(binding);
    }
    if (!blocked.size) this.blocked.delete(pad.index);
  }

  private updateDpadBlocks(pad: StandardPad): void {
    const blocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
    for (const direction of DPAD_DIRECTIONS) {
      if (this.bindingActive(pad, direction)) blocked.add(direction);
      else blocked.delete(direction);
    }
    if (blocked.size) this.blocked.set(pad.index, blocked);
    else this.blocked.delete(pad.index);
  }

  private mappedBindingActive(pad: StandardPad, binding: FrameGamepadBinding, kind: ActionKinds[string]): boolean {
    if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (Object.hasOwn(DPAD_BUTTONS, binding)) return this.bindingActive(pad, binding as DpadDirection);
    return this.active(this.readBinding(pad, binding, kind));
  }

  private bindingActive(pad: StandardPad, binding: PhysicalBinding): boolean {
    if (Object.hasOwn(STICK_AXES, binding)) {
      const axis = STICK_AXES[binding as StickAxis];
      return this.deadZone(pad.axes[axis] ?? 0) !== 0;
    }
    const button = pad.buttons[HOST_BUTTONS.indexOf(binding as (typeof HOST_BUTTONS)[number])];
    return button !== undefined && (button.pressed || button.value !== 0);
  }

  private active(value: ActionValue): boolean {
    return typeof value === 'boolean'
      ? value
      : typeof value === 'number'
        ? value !== 0
        : value.x !== 0 || value.y !== 0;
  }

  private readBinding(
    pad: StandardPad,
    binding: FrameGamepadBinding,
    kind: ActionKinds[string],
    blocked?: ReadonlySet<PhysicalBinding>,
  ): ActionValue {
    if (isExternalStickAxis(binding)) {
      return this.deadZone(pad.axes[STICK_AXES[EXTERNAL_STICK_AXES[binding]]] ?? 0);
    }
    if (binding === 'leftStick' || binding === 'rightStick') {
      const offset = STICK_AXES[binding];
      const x = this.deadZone(pad.axes[offset] ?? 0);
      const y = this.deadZone(pad.axes[offset + 1] ?? 0);
      return kind === 'axis' ? x : { x, y };
    }
    if (binding === 'dpad') {
      const pressed = (direction: DpadDirection) =>
        Number(!blocked?.has(direction) && (pad.buttons[DPAD_BUTTONS[direction]]?.pressed ?? false));
      return {
        x: pressed('right') - pressed('left'),
        y: pressed('down') - pressed('up'),
      };
    }
    const button = pad.buttons[HOST_BUTTONS.indexOf(binding)];
    return kind === 'axis' ? (button?.value ?? 0) : (button?.pressed ?? false);
  }

  private snapshot(pad: StandardPad, playerIndex: number): PadSnapshot {
    return {
      playerIndex,
      deviceIndex: pad.index,
      buttons: pad.buttons.map((button) => button.value),
      axes: [...pad.axes],
      timestamp: pad.timestamp,
    };
  }

  private anyButtonPressed(pad: StandardPad): boolean {
    return pad.buttons.some((button) => button.pressed || button.value > 0.5);
  }

  private deadZone(value: number): number {
    return Math.abs(value) < 0.15 ? 0 : value;
  }

  private sameActions(left: Record<string, ActionValue>, right: Record<string, ActionValue>): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  private neutralActions(actions: Record<string, ActionValue>): Record<string, ActionValue> {
    return Object.fromEntries(
      Object.entries(actions).map(([action, value]) => [
        action,
        typeof value === 'boolean' ? false : typeof value === 'number' ? 0 : { x: 0, y: 0 },
      ]),
    );
  }
}
