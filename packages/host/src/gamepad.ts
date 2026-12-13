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
type SnapshotCapture = (snapshot: PadSnapshot, armed: boolean) => void;
type ActiveCapture = { poller: GamepadPoller; callback: SnapshotCapture };
type CaptureGroup = { pollers: Set<GamepadPoller>; capture?: ActiveCapture };

const documentCaptures = new WeakMap<Document, CaptureGroup>();

export interface GamepadPollerOptions {
  document?: Document;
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
  private readonly captureGroup: CaptureGroup;
  private readonly ownerDocument: Document | undefined;
  private readonly getGamepads: () => readonly (StandardPad | null)[];
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly now: () => number;
  private mapping: GamepadMapping = {};
  private actions: ActionKinds = {};
  private mode: 'play' | 'edit' = 'play';
  private rafHandle: number | undefined;

  constructor(private readonly options: GamepadPollerOptions = {}) {
    const document = options.document ?? globalThis.document;
    this.ownerDocument = document;
    this.captureGroup = (document && documentCaptures.get(document)) ?? { pollers: new Set() };
    if (document) documentCaptures.set(document, this.captureGroup);
    const view = document?.defaultView ?? globalThis.window;
    this.getGamepads =
      options.getGamepads ??
      (() => {
        try {
          return view.navigator.getGamepads?.() ?? [];
        } catch (error) {
          if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'SecurityError')
            return [];
          throw error;
        }
      });
    this.raf = options.raf ?? view.requestAnimationFrame.bind(view);
    this.cancelRaf = options.cancelRaf ?? view.cancelAnimationFrame.bind(view);
    this.now = options.now ?? (() => performance.now());
  }

  setMapping(mapping: GamepadMapping | undefined, actions: ActionKinds, contextChanged = false): void {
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
        } else if (this.active(value)) blocked.add(binding);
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
    else this.blockHeldBindings(true);
    this.mode = mode;
  }

  /** Route physical controls to a host dialog and seed its edges before it can act on a press. */
  captureSnapshots(callback: SnapshotCapture): () => void {
    const capture = { poller: this, callback };
    this.captureGroup.capture = capture;
    this.releasePrevious();
    for (const peer of this.captureGroup.pollers) {
      if (peer !== this) peer.releasePrevious();
    }
    for (const pad of this.getGamepads()) {
      if (pad?.connected) callback(this.snapshot(pad, this.claims.get(pad.index) ?? 0), false);
    }
    return () => this.releaseCapture(capture);
  }

  private releaseCapture(capture: ActiveCapture): void {
    if (this.captureGroup.capture !== capture) return;
    this.blockHeldBindings();
    for (const peer of this.captureGroup.pollers) {
      if (peer !== this) peer.blockHeldBindings();
    }
    delete this.captureGroup.capture;
  }

  private blockHeldBindings(claimHeldPads = false): void {
    // Play and dialog dismissal can precede Ready or a new control layout.
    for (const pad of this.getGamepads()) {
      if (!pad?.connected) continue;
      this.releaseInactiveBindings(pad);
      if (claimHeldPads && !this.claims.has(pad.index)) {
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
    this.captureGroup.pollers.add(this);
    const loop = () => {
      const current = this.rafHandle;
      this.poll();
      if (current !== undefined && this.rafHandle === current) this.rafHandle = this.raf(loop);
    };
    this.rafHandle = this.raf(loop);
    this.ownerDocument?.addEventListener('visibilitychange', this.rescanVisible);
    this.ownerDocument?.addEventListener('resume', this.rescanVisible);
    this.ownerDocument?.defaultView?.addEventListener('pageshow', this.onPageShow);
  }

  stop(): void {
    this.captureGroup.pollers.delete(this);
    const capture = this.captureGroup.capture;
    if (capture?.poller === this) this.releaseCapture(capture);
    if (this.rafHandle === undefined) return;
    this.cancelRaf(this.rafHandle);
    this.rafHandle = undefined;
    this.ownerDocument?.removeEventListener('visibilitychange', this.rescanVisible);
    this.ownerDocument?.removeEventListener('resume', this.rescanVisible);
    this.ownerDocument?.defaultView?.removeEventListener('pageshow', this.onPageShow);
  }

  private readonly rescanVisible = (): void => {
    if (this.ownerDocument?.visibilityState === 'visible') this.poll();
  };

  private readonly onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) this.rescanVisible();
  };

  poll(at = this.now()): void {
    const capture = this.captureGroup.capture;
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
      if (capture) {
        if (capture.poller === this && this.captureGroup.capture === capture) {
          if (this.anyButtonPressed(pad)) this.options.onActivity?.(at);
          capture.callback(this.snapshot(pad, this.claims.get(pad.index) ?? 0), true);
        }
        continue;
      }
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
      if (blockedVertical || (binding !== 'dpad' && blocked?.has(binding))) {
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

  private mappedBindingActive(pad: StandardPad, binding: HostBinding, kind: ActionKinds[string]): boolean {
    if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (Object.hasOwn(DPAD_BUTTONS, binding)) return this.bindingActive(pad, binding);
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
    binding: HostBinding,
    kind: ActionKinds[string],
    blocked?: ReadonlySet<PhysicalBinding>,
  ): ActionValue {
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
