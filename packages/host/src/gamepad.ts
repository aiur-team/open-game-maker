import type { GameManifest } from '@ogm/contracts/game';
import {
  HOST_BUTTONS,
  MAX_PLAYERS,
  type ActionFrame,
  type ActionValue,
  type HostBinding,
  type HostButton,
} from '@ogm/contracts/input';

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
export type ExternalGamepadMapping = Record<string, PollBinding>;
export type ActionKinds = GameManifest['inputs']['actions'];
export type ClaimedPad = { readonly deviceIndex: number; readonly playerIndex: number; readonly id: string };
export type GamepadSystemButton = 'pause' | 'back';
export type GamepadSystemInput = { deviceIndex: number; button: HostButton };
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
  onConnection?: (pads: readonly ClaimedPad[]) => void;
  onSystemButton?: (button: GamepadSystemButton, playerIndex: number, input: GamepadSystemInput) => void;
}

export const DEFAULT_GAMEPAD_BUTTONS = ['south', 'west', 'east', 'north', 'l1', 'r1'] as const;

type DirectionalButtons = { up: HostButton; down: HostButton; left: HostButton; right: HostButton };
const DPAD_BUTTONS = { up: 'up', down: 'down', left: 'left', right: 'right' } as const;
const FACE_BUTTONS = { up: 'north', down: 'south', left: 'west', right: 'east' } as const;
const DPAD_DIRECTIONS: readonly HostButton[] = Object.values(DPAD_BUTTONS);
const FACE_DIRECTIONS = Object.values(FACE_BUTTONS);

const STICKS = ['leftStick', 'rightStick'] as const;
type Stick = (typeof STICKS)[number];

const EXTERNAL_AXES = {
  leftStickX: { index: 0, stick: 'leftStick' },
  leftStickY: { index: 1, stick: 'leftStick' },
  rightStickX: { index: 2, stick: 'rightStick' },
  rightStickY: { index: 3, stick: 'rightStick' },
} as const;
type ExternalAxis = keyof typeof EXTERNAL_AXES;
type PollBinding = HostBinding | ExternalAxis;
type PhysicalBinding = HostButton | ExternalAxis | Stick;
// The regular player handoff tracks each physical axis independently.
const PHYSICAL_BINDINGS: PhysicalBinding[] = [...(Object.keys(EXTERNAL_AXES) as ExternalAxis[]), ...HOST_BUTTONS];

const EXTERNAL_BUTTONS = {
  a: 'south',
  b: 'east',
  x: 'west',
  y: 'north',
  lb: 'l1',
  rb: 'r1',
  lt: 'l2',
  rt: 'r2',
  select: 'select',
  start: 'start',
} as const;

function isExternalAxis(binding: string): binding is ExternalAxis {
  return Object.hasOwn(EXTERNAL_AXES, binding);
}

/** External integrations use historical button aliases on their capability-scoped manifest field. */
export function externalPadBinding(kind: ActionKinds[string], alias: unknown): PollBinding | undefined {
  if (typeof alias !== 'string') return undefined;
  if (kind === 'stick') return alias === 'leftStick' || alias === 'rightStick' || alias === 'dpad' ? alias : undefined;
  if (kind === 'axis' && isExternalAxis(alias)) return alias;
  if (Object.hasOwn(EXTERNAL_BUTTONS, alias)) return EXTERNAL_BUTTONS[alias as keyof typeof EXTERNAL_BUTTONS];
  return undefined;
}

/** Rig overrides use positional bindings, and may bind a scalar axis to a stick's horizontal component. */
export function externalPadOverride(kind: ActionKinds[string], binding?: HostBinding): HostBinding | undefined {
  if (binding === 'leftStick' || binding === 'rightStick') return kind === 'button' ? undefined : binding;
  if (binding === 'dpad' || binding === 'faceDiamond') return kind === 'stick' ? binding : undefined;
  return kind === 'stick' ? undefined : binding;
}

/** Left/right stick bindings are also used as whole-stick guards during an external remap. */
function stickForBinding(binding: PollBinding): Stick | undefined {
  if (isExternalAxis(binding)) return EXTERNAL_AXES[binding].stick;
  if (binding === 'leftStick' || binding === 'rightStick') return binding;
  return undefined;
}

function stickActionKinds(
  stick: Stick,
  mapping: ExternalGamepadMapping,
  actions: ActionKinds,
): Set<ActionKinds[string]> {
  const kinds = new Set<ActionKinds[string]>();
  for (const [action, kind] of Object.entries(actions)) {
    const binding = mapping[action];
    if ((kind === 'stick' && binding === stick) || (kind === 'axis' && binding && stickForBinding(binding) === stick))
      kinds.add(kind);
  }
  return kinds;
}

function normalizeDiagonal({ x, y }: { x: number; y: number }): { x: number; y: number } {
  return x && y ? { x: x * Math.SQRT1_2, y: y * Math.SQRT1_2 } : { x, y };
}

export function defaultGamepadMapping(actions: ActionKinds): GamepadMapping {
  const mapping: GamepadMapping = Object.create(null) as GamepadMapping;
  const buttons = DEFAULT_GAMEPAD_BUTTONS;
  let stick = 0;
  let button = 0;
  for (const [action, kind] of Object.entries(actions)) {
    if (kind === 'stick') mapping[action] = STICKS[Math.min(stick++, STICKS.length - 1)]!;
    else if (kind === 'button') mapping[action] = buttons[Math.min(button++, buttons.length - 1)]!;
  }
  return mapping;
}

export class GamepadPoller {
  lastInputAt = -Infinity;

  private readonly frameCallbacks = new Set<FrameCallback>();
  private readonly snapshotCallbacks = new Set<SnapshotCallback>();
  private readonly claims = new Map<number, ClaimedPad>();
  private readonly systemHeld = new Map<number, Set<HostButton>>();
  private readonly blocked = new Map<number, Set<PhysicalBinding>>();
  private readonly previous = new Map<number, { actions: Record<string, ActionValue>; sentAt: number }>();
  private readonly getGamepads: () => readonly (StandardPad | null)[];
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly now: () => number;
  private mapping: ExternalGamepadMapping = {};
  private externalMapping = false;
  private actions: ActionKinds = {};
  private compositeDpad = true;
  private systemButtons: { pause: readonly HostButton[]; back?: HostButton } = { pause: ['start'], back: 'select' };
  private systemBack: HostButton | undefined = 'select';
  private mode: 'play' | 'edit' = 'play';
  private rafHandle: number | undefined;
  private reportingConnections = false;

  constructor(private readonly options: GamepadPollerOptions = {}) {
    this.getGamepads = options.getGamepads ?? (() => navigator.getGamepads?.() ?? []);
    this.raf = options.raf ?? window.requestAnimationFrame.bind(window);
    this.cancelRaf = options.cancelRaf ?? window.cancelAnimationFrame.bind(window);
    this.now = options.now ?? (() => performance.now());
  }

  setMapping(
    mapping: GamepadMapping | undefined,
    actions: ActionKinds,
    contextChanged = false,
    fillMissing = true,
  ): void {
    this.applyMapping(mapping, actions, contextChanged, fillMissing, false);
  }

  /** The external adapter supplies all bindings, including any scalar stick components. */
  setExternalMapping(mapping: ExternalGamepadMapping, actions: ActionKinds, contextChanged = false): void {
    this.applyMapping(mapping, actions, contextChanged, false, true);
  }

  private applyMapping(
    mapping: ExternalGamepadMapping | undefined,
    actions: ActionKinds,
    contextChanged: boolean,
    fillMissing: boolean,
    external: boolean,
  ): void {
    const nextMapping: ExternalGamepadMapping = fillMissing ? defaultGamepadMapping(actions) : Object.create(null);
    for (const [action, binding] of Object.entries(mapping ?? {})) {
      if (Object.hasOwn(actions, action)) nextMapping[action] = binding;
    }
    if (
      !contextChanged &&
      this.externalMapping === external &&
      JSON.stringify(this.actions) === JSON.stringify(actions) &&
      JSON.stringify(this.mapping) === JSON.stringify(nextMapping)
    ) {
      return;
    }
    const remappedSticks: Stick[] = [];
    if (this.externalMapping || external) {
      for (const stick of STICKS) {
        const oldKinds = stickActionKinds(stick, this.mapping, this.actions);
        const newKinds = stickActionKinds(stick, nextMapping, actions);
        const changedKind =
          (oldKinds.has('axis') && newKinds.has('stick')) || (oldKinds.has('stick') && newKinds.has('axis'));
        const becameActive = contextChanged && this.externalMapping && oldKinds.size === 0 && newKinds.size > 0;
        if (changedKind || becameActive) remappedSticks.push(stick);
      }
    }
    if (contextChanged || this.claims.size > 0 || remappedSticks.length > 0) {
      const physicalInputs: PhysicalBinding[] = [...DPAD_DIRECTIONS];
      if (Object.values(this.mapping).includes('faceDiamond') || Object.values(nextMapping).includes('faceDiamond')) {
        physicalInputs.push(...FACE_DIRECTIONS);
      }
      if (this.compositeDpad) {
        // The last action frame may contain D-pad motion instead of the physical stick position.
        for (const [action, kind] of Object.entries(this.actions)) {
          if (this.mapping[action] !== 'leftStick') continue;
          physicalInputs.push('leftStickX');
          if (kind !== 'axis') physicalInputs.push('leftStickY');
        }
      }
      // A layout can change between polls. Sample the physical inputs at the transition.
      for (const pad of this.getGamepads()) {
        if (!pad?.connected) continue;
        const claim = this.claims.get(pad.index);
        // Profile selection can precede a new claim's first input frame.
        if (this.reportingConnections && claim && !this.previous.has(claim.playerIndex)) continue;
        const blocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
        if (contextChanged || claim) {
          for (const input of physicalInputs) {
            if (this.bindingActive(pad, input)) blocked.add(input);
            else blocked.delete(input);
          }
        }
        for (const stick of remappedSticks) {
          if (this.bindingActive(pad, stick)) blocked.add(stick);
          else {
            blocked.delete(stick);
            blocked.delete(`${stick}X`);
            blocked.delete(`${stick}Y`);
          }
        }
        if (blocked.size) this.blocked.set(pad.index, blocked);
        else this.blocked.delete(pad.index);
      }
    }
    this.releasePrevious(remappedSticks);
    this.actions = actions;
    this.mapping = nextMapping;
    this.externalMapping = external;
    this.compositeDpad = !external && !Object.values(nextMapping).includes('dpad');
    this.updateSystemBack();
  }

  setSystemButtons(spec: { pause: readonly HostButton[]; back?: HostButton }): void {
    this.systemButtons = spec;
    this.updateSystemBack();
  }

  private updateSystemBack(): void {
    const back = this.systemButtons.back;
    this.systemBack = back && !Object.values(this.mapping).includes(back) ? back : undefined;
  }

  /** Release the previous context before a physical button can acquire a new meaning. */
  private releasePrevious(sampledSticks: readonly Stick[] = []): void {
    for (const { deviceIndex, playerIndex } of this.claims.values()) {
      const previous = this.previous.get(playerIndex);
      if (!previous) continue;
      const neutral = this.neutralActions(previous.actions);
      const blocked = this.blocked.get(deviceIndex) ?? new Set<PhysicalBinding>();
      for (const [action, value] of Object.entries(previous.actions)) {
        const binding = this.mapping[action];
        if (!binding || binding === 'dpad' || binding === 'faceDiamond' || Object.hasOwn(DPAD_BUTTONS, binding)) {
          continue;
        }
        if (binding === 'leftStick' && this.compositeDpad) continue;
        const stick = stickForBinding(binding);
        if (stick && sampledSticks.includes(stick)) continue;
        if (stick && this.externalMapping && (typeof value === 'object' || isExternalAxis(binding))) {
          if (this.active(value)) blocked.add(stick);
        } else if ((binding === 'leftStick' || binding === 'rightStick') && typeof value === 'object') {
          if (value.x !== 0) blocked.add(`${binding}X`);
          if (value.y !== 0) blocked.add(`${binding}Y`);
        } else if (this.active(value)) {
          blocked.add(binding === 'leftStick' || binding === 'rightStick' ? `${binding}X` : binding);
        }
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
      const pads = Array.from(this.getGamepads());
      let connectionsChanged = false;
      // The game can publish a new layout after Play, so sample even unmapped and unclaimed controls.
      for (const pad of pads) {
        if (!pad?.connected) continue;
        this.releaseInactiveBindings(pad);
        if (!this.claims.has(pad.index)) {
          const held = Object.entries(this.actions).some(([action, kind]) => {
            const binding = this.mapping[action];
            return binding && this.mappedBindingActive(pad, binding, kind);
          });
          if ((held || this.anyButtonPressed(pad)) && this.claim(pad)) connectionsChanged = true;
        }
        const blocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
        for (const binding of PHYSICAL_BINDINGS) {
          if (this.bindingActive(pad, binding)) blocked.add(binding);
        }
        if (blocked.size) this.blocked.set(pad.index, blocked);
      }
      if (connectionsChanged) this.reportConnections();
      for (const pad of pads) {
        if (!pad?.connected) continue;
        const claim = this.claims.get(pad.index);
        if (claim) this.readSystemEdges(pad, claim.playerIndex);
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
    const sampledAt = performance.timeOrigin + at;
    const connected = new Map(pads.flatMap((pad) => (pad?.connected ? [[pad.index, pad.id] as const] : [])));
    for (const deviceIndex of this.blocked.keys()) {
      if (!connected.has(deviceIndex)) this.blocked.delete(deviceIndex);
    }
    let connectionsChanged = false;
    for (const { deviceIndex, playerIndex, id } of this.claims.values()) {
      if (connected.get(deviceIndex) === id) continue;
      const previous = this.previous.get(playerIndex);
      if (this.mode === 'play' && previous) {
        const actions = this.neutralActions(previous.actions);
        if (!this.sameActions(previous.actions, actions)) {
          const frame: ActionFrame = {
            playerIndex,
            tick: Math.max(0, Math.floor(at)),
            source: 'gamepad',
            browserGamepad: { deviceIndex, bindings: { ...this.mapping }, sampledAt },
            actions,
          };
          for (const callback of this.frameCallbacks) callback(frame);
        }
      }
      this.claims.delete(deviceIndex);
      this.blocked.delete(deviceIndex);
      this.systemHeld.delete(deviceIndex);
      this.previous.delete(playerIndex);
      connectionsChanged = true;
    }
    for (const pad of pads) {
      if (!pad?.connected) continue;
      this.releaseInactiveBindings(pad);
      if (!this.claims.has(pad.index) && this.anyButtonPressed(pad) && this.claim(pad)) connectionsChanged = true;
    }
    if (connectionsChanged) this.reportConnections();
    for (const pad of pads) {
      if (!pad?.connected) continue;
      const claim = this.claims.get(pad.index);
      if (!claim) continue;
      const { playerIndex } = claim;
      const snapshot = this.snapshot(pad, playerIndex);
      if (this.anyButtonPressed(pad) || pad.axes.some((value) => Math.abs(value) > 0.15)) {
        this.lastInputAt = at;
        this.options.onActivity?.(at);
      }
      this.readSystemEdges(pad, playerIndex);
      if (this.mode === 'edit') {
        for (const callback of this.snapshotCallbacks) callback(snapshot);
        continue;
      }
      const actions = this.mapActions(pad);
      const previous = this.previous.get(playerIndex);
      if (previous && this.sameActions(previous.actions, actions) && at - previous.sentAt < 250) continue;
      this.previous.set(playerIndex, { actions, sentAt: at });
      const frame: ActionFrame = {
        playerIndex,
        tick: Math.max(0, Math.floor(at)),
        source: 'gamepad',
        browserGamepad: { deviceIndex: pad.index, bindings: { ...this.mapping }, sampledAt },
        actions,
      };
      for (const callback of this.frameCallbacks) callback(frame);
    }
  }

  private claim(pad: StandardPad): boolean {
    const used = new Set([...this.claims.values()].map(({ playerIndex }) => playerIndex));
    for (let playerIndex = 0; playerIndex < MAX_PLAYERS; playerIndex += 1) {
      if (!used.has(playerIndex)) {
        this.claims.set(pad.index, { deviceIndex: pad.index, playerIndex, id: pad.id });
        return true;
      }
    }
    return false;
  }

  private reportConnections(): void {
    this.reportingConnections = true;
    try {
      this.options.onConnection?.([...this.claims.values()]);
    } finally {
      this.reportingConnections = false;
    }
  }

  private readSystemEdges(pad: StandardPad, playerIndex: number): void {
    const receive = this.options.onSystemButton;
    if (!receive) return;
    const { pause } = this.systemButtons;
    const systemBack = this.systemBack;
    const previous = this.systemHeld.get(pad.index);
    const held = new Set(HOST_BUTTONS.filter((_, index) => pad.buttons[index]?.pressed));
    this.systemHeld.set(pad.index, held);
    if (this.mode !== 'play') return;
    const pauseButton = pause.find((button) => held.has(button) && !previous?.has(button));
    if (pauseButton) receive('pause', playerIndex, { deviceIndex: pad.index, button: pauseButton });
    if (systemBack && held.has(systemBack) && !previous?.has(systemBack)) {
      receive('back', playerIndex, { deviceIndex: pad.index, button: systemBack });
    }
  }

  private mapActions(pad: StandardPad): Record<string, ActionValue> {
    const values: Record<string, ActionValue> = Object.create(null) as Record<string, ActionValue>;
    const blocked = this.blocked.get(pad.index);
    for (const [action, kind] of Object.entries(this.actions)) {
      const binding = this.mapping[action];
      if (!binding) continue;
      if (this.options.onSystemButton && this.systemButtons.pause.some((button) => button === binding)) continue;
      values[action] = this.readBinding(pad, binding, kind, blocked);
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

  private mappedBindingActive(pad: StandardPad, binding: PollBinding, kind: ActionKinds[string]): boolean {
    if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (binding === 'faceDiamond') return FACE_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (Object.hasOwn(DPAD_BUTTONS, binding)) return this.bindingActive(pad, binding);
    return this.active(this.readBinding(pad, binding, kind));
  }

  private bindingActive(pad: StandardPad, binding: PhysicalBinding): boolean {
    if (isExternalAxis(binding)) return this.readAxis(pad, binding) !== 0;
    if (binding === 'leftStick' || binding === 'rightStick')
      return this.readAxis(pad, `${binding}X`) !== 0 || this.readAxis(pad, `${binding}Y`) !== 0;
    const button = pad.buttons[HOST_BUTTONS.indexOf(binding)];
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
    binding: PollBinding,
    kind: ActionKinds[string],
    blocked?: ReadonlySet<PhysicalBinding>,
  ): ActionValue {
    if (isExternalAxis(binding)) {
      return blocked?.has(binding) || blocked?.has(EXTERNAL_AXES[binding].stick) ? 0 : this.readAxis(pad, binding);
    }
    if (binding === 'leftStick' || binding === 'rightStick') {
      const analogBlocked =
        blocked?.has(binding) || blocked?.has(`${binding}X`) || (kind !== 'axis' && blocked?.has(`${binding}Y`));
      let vector = analogBlocked
        ? { x: 0, y: 0 }
        : { x: this.readAxis(pad, `${binding}X`), y: this.readAxis(pad, `${binding}Y`) };
      if (binding === 'leftStick' && this.compositeDpad) {
        const dpad = normalizeDiagonal(this.directionalVector(pad, DPAD_BUTTONS, blocked));
        if (Math.hypot(dpad.x, dpad.y) > Math.hypot(vector.x, vector.y)) vector = dpad;
      }
      return kind === 'axis' ? vector.x : vector;
    }
    if (binding === 'dpad') return this.directionalVector(pad, DPAD_BUTTONS, blocked);
    if (binding === 'faceDiamond') return normalizeDiagonal(this.directionalVector(pad, FACE_BUTTONS, blocked));
    const button = blocked?.has(binding) ? undefined : pad.buttons[HOST_BUTTONS.indexOf(binding)];
    return kind === 'axis' ? (button?.value ?? 0) : (button?.pressed ?? false);
  }

  private readAxis(pad: StandardPad, binding: ExternalAxis): number {
    return this.deadZone(pad.axes[EXTERNAL_AXES[binding].index] ?? 0);
  }

  private directionalVector(
    pad: StandardPad,
    { up, down, left, right }: DirectionalButtons,
    blocked?: ReadonlySet<PhysicalBinding>,
  ): { x: number; y: number } {
    const pressed = (button: HostButton) =>
      Number(!blocked?.has(button) && (pad.buttons[HOST_BUTTONS.indexOf(button)]?.pressed ?? false));
    return { x: pressed(right) - pressed(left), y: pressed(down) - pressed(up) };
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
