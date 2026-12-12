import type { GameManifest } from '@ogm/contracts/game';
import { HOST_BUTTONS, MAX_PLAYERS, type ActionFrame, type ActionValue, type HostBinding } from '@ogm/contracts/input';

export {
  HOST_BUTTONS,
  hostBindingSchema,
  hostButtonSchema,
  type HostBinding,
  type HostButton,
} from '@ogm/contracts/input';

export type GamepadMapping = Record<string, HostBinding>;
export type ExternalGamepadMapping = Record<string, PollBinding>;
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
  getGamepads?: () => readonly (Gamepad | null)[];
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

const EXTERNAL_AXES = {
  leftStickX: { index: 0, stick: 'leftStick' },
  leftStickY: { index: 1, stick: 'leftStick' },
  rightStickX: { index: 2, stick: 'rightStick' },
  rightStickY: { index: 3, stick: 'rightStick' },
} as const;
type ExternalAxis = keyof typeof EXTERNAL_AXES;
type PollBinding = HostBinding | ExternalAxis;

export function isExternalAxis(binding: string): binding is ExternalAxis {
  return Object.hasOwn(EXTERNAL_AXES, binding);
}

/** Axis and vector mappings of one stick share a physical control. */
function physicalBinding(binding: PollBinding): HostBinding {
  return isExternalAxis(binding) ? EXTERNAL_AXES[binding].stick : binding;
}

function stickActionKinds(
  stick: HostBinding,
  mapping: ExternalGamepadMapping,
  actions: ActionKinds,
): Set<ActionKinds[string]> {
  const kinds = new Set<ActionKinds[string]>();
  for (const [action, kind] of Object.entries(actions)) {
    const binding = mapping[action];
    if ((kind === 'stick' && binding === stick) || (kind === 'axis' && binding && physicalBinding(binding) === stick))
      kinds.add(kind);
  }
  return kinds;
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
  private readonly blocked = new Map<number, Map<HostBinding, Set<ActionKinds[string]>>>();
  private readonly previous = new Map<number, { actions: Record<string, ActionValue>; sentAt: number }>();
  private readonly getGamepads: () => readonly (Gamepad | null)[];
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly now: () => number;
  private mapping: ExternalGamepadMapping = {};
  private externalMapping = false;
  private actions: ActionKinds = {};
  private mode: 'play' | 'edit' = 'play';
  private rafHandle: number | undefined;

  constructor(private readonly options: GamepadPollerOptions = {}) {
    this.getGamepads = options.getGamepads ?? (() => navigator.getGamepads?.() ?? []);
    this.raf = options.raf ?? window.requestAnimationFrame.bind(window);
    this.cancelRaf = options.cancelRaf ?? window.cancelAnimationFrame.bind(window);
    this.now = options.now ?? (() => performance.now());
  }

  setMapping(mapping: GamepadMapping | undefined, actions: ActionKinds, contextChanged = false): void {
    this.applyMapping(mapping, actions, contextChanged);
  }

  /** The external adapter can bind a scalar action to one component of a physical stick. */
  setExternalMapping(mapping: ExternalGamepadMapping, actions: ActionKinds, contextChanged = false): void {
    this.applyMapping(mapping, actions, contextChanged, true);
  }

  private applyMapping(
    mapping: ExternalGamepadMapping | undefined,
    actions: ActionKinds,
    contextChanged: boolean,
    external = false,
  ): void {
    const nextMapping = { ...defaultGamepadMapping(actions), ...mapping };
    if (
      !contextChanged &&
      JSON.stringify(this.actions) === JSON.stringify(actions) &&
      JSON.stringify(this.mapping) === JSON.stringify(nextMapping)
    ) {
      this.externalMapping = external;
      return;
    }
    const remappedSticks: HostBinding[] = [];
    if (this.externalMapping || external) {
      for (const stick of ['leftStick', 'rightStick'] as const) {
        const oldKinds = stickActionKinds(stick, this.mapping, this.actions);
        const newKinds = stickActionKinds(stick, nextMapping, actions);
        if ((oldKinds.has('axis') && newKinds.has('stick')) || (oldKinds.has('stick') && newKinds.has('axis')))
          remappedSticks.push(stick);
      }
    }
    if (contextChanged || this.claims.size > 0) {
      // Layout messages can arrive between polls. Sample the physical controls held at the transition.
      for (const pad of Array.from(this.getGamepads())) {
        if (!pad?.connected || (!contextChanged && !this.claims.has(pad.index))) continue;
        this.updateDpadBlocks(pad);
        for (const stick of remappedSticks) {
          if (this.bindingActive(pad, stick, 'stick')) this.blockBinding(pad.index, stick, 'stick');
          else this.blocked.get(pad.index)?.delete(stick);
        }
      }
    }
    this.releasePrevious(remappedSticks);
    this.actions = actions;
    this.mapping = nextMapping;
    this.externalMapping = external;
  }

  /** Release the previous context before a physical button can acquire a new meaning. */
  private releasePrevious(sampledSticks: readonly HostBinding[] = []): void {
    for (const [deviceIndex, playerIndex] of this.claims) {
      const previous = this.previous.get(playerIndex);
      if (!previous) continue;
      const neutral = this.neutralActions(previous.actions);
      for (const [action, value] of Object.entries(previous.actions)) {
        const binding = this.mapping[action];
        const kind = this.actions[action];
        if (
          binding &&
          binding !== 'dpad' &&
          !Object.hasOwn(DPAD_BUTTONS, binding) &&
          !sampledSticks.includes(physicalBinding(binding)) &&
          kind &&
          this.active(value)
        ) {
          this.blockBinding(deviceIndex, binding, kind);
        }
      }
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
    if (this.mode === 'play' && mode === 'edit') this.releasePrevious();
    if (this.mode === 'edit' && mode === 'play') {
      const pads = Array.from(this.getGamepads());
      for (const pad of pads) {
        if (!pad?.connected || this.claims.has(pad.index)) continue;
        const held = Object.entries(this.actions).some(([action, kind]) => {
          const binding = this.mapping[action];
          return binding && this.bindingActive(pad, binding, kind);
        });
        if (held || this.anyButtonPressed(pad)) this.claim(pad.index);
      }
      for (const deviceIndex of this.claims.keys()) {
        const pad = pads.find((item) => item?.connected && item.index === deviceIndex);
        if (!pad) continue;
        this.releaseInactiveBindings(pad);
        this.updateDpadBlocks(pad);
        for (const [action, kind] of Object.entries(this.actions)) {
          const binding = this.mapping[action];
          if (
            binding &&
            binding !== 'dpad' &&
            !Object.hasOwn(DPAD_BUTTONS, binding) &&
            this.bindingActive(pad, binding, kind)
          ) {
            this.blockBinding(deviceIndex, binding, kind);
          }
        }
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
  }

  stop(): void {
    if (this.rafHandle === undefined) return;
    this.cancelRaf(this.rafHandle);
    this.rafHandle = undefined;
  }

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
      if (!this.claims.has(pad.index)) {
        this.releaseInactiveBindings(pad);
        if (this.anyButtonPressed(pad)) this.claim(pad.index);
      }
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

  private mapActions(pad: Gamepad): Record<string, ActionValue> {
    const values: Record<string, ActionValue> = Object.create(null) as Record<string, ActionValue>;
    this.releaseInactiveBindings(pad);
    const blocked = this.blocked.get(pad.index);
    for (const [action, kind] of Object.entries(this.actions)) {
      const binding = this.mapping[action];
      if (!binding) continue;
      const value = this.readBinding(pad, binding, kind, blocked);
      if (blocked?.has(physicalBinding(binding))) {
        values[action] = this.neutralActions({ [action]: value })[action]!;
      } else values[action] = value;
    }
    return values;
  }

  private releaseInactiveBindings(pad: Gamepad): void {
    const blocked = this.blocked.get(pad.index);
    for (const [binding, kinds] of blocked ?? []) {
      const previousActive = [...kinds].some((kind) => this.bindingActive(pad, binding, kind));
      const currentActive = Object.entries(this.actions).some(([action, kind]) => {
        const mapped = this.mapping[action];
        return mapped && physicalBinding(mapped) === binding && this.bindingActive(pad, mapped, kind);
      });
      if (!previousActive && !currentActive) blocked!.delete(binding);
    }
  }

  private blockBinding(deviceIndex: number, binding: PollBinding, kind: ActionKinds[string]): void {
    const physical = physicalBinding(binding);
    const blocked = this.blocked.get(deviceIndex) ?? new Map<HostBinding, Set<ActionKinds[string]>>();
    const kinds = blocked.get(physical) ?? new Set<ActionKinds[string]>();
    // Axis aliases can acquire a vector action in the next layout. Wait for their whole stick to settle.
    kinds.add(physical === binding ? kind : 'stick');
    blocked.set(physical, kinds);
    this.blocked.set(deviceIndex, blocked);
  }

  private updateDpadBlocks(pad: Gamepad): void {
    const blocked = this.blocked.get(pad.index);
    for (const direction of DPAD_DIRECTIONS) {
      if (this.dpadDirectionActive(pad, direction)) this.blockBinding(pad.index, direction, 'button');
      else blocked?.delete(direction);
    }
  }

  private dpadDirectionActive(pad: Gamepad, direction: DpadDirection): boolean {
    const button = pad.buttons[DPAD_BUTTONS[direction]];
    return button !== undefined && (button.pressed || button.value !== 0);
  }

  private bindingActive(pad: Gamepad, binding: PollBinding, kind: ActionKinds[string]): boolean {
    if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => this.dpadDirectionActive(pad, direction));
    if (Object.hasOwn(DPAD_BUTTONS, binding)) return this.dpadDirectionActive(pad, binding as DpadDirection);
    return this.active(this.readBinding(pad, binding, kind));
  }

  private active(value: ActionValue): boolean {
    return typeof value === 'boolean'
      ? value
      : typeof value === 'number'
        ? value !== 0
        : value.x !== 0 || value.y !== 0;
  }

  private readBinding(
    pad: Gamepad,
    binding: PollBinding,
    kind: ActionKinds[string],
    blocked?: ReadonlyMap<HostBinding, unknown>,
  ): ActionValue {
    if (isExternalAxis(binding)) return this.deadZone(pad.axes[EXTERNAL_AXES[binding].index] ?? 0);
    if (binding === 'leftStick' || binding === 'rightStick') {
      const offset = binding === 'leftStick' ? 0 : 2;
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

  private snapshot(pad: Gamepad, playerIndex: number): PadSnapshot {
    return {
      playerIndex,
      deviceIndex: pad.index,
      buttons: pad.buttons.map((button) => button.value),
      axes: [...pad.axes],
      timestamp: pad.timestamp,
    };
  }

  private anyButtonPressed(pad: Gamepad): boolean {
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
