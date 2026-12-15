import { HOST_BUTTONS, MAX_PLAYERS, type ActionFrame, type ActionValue, type HostButton } from '@ogm/contracts/input';

import type { StandardPad } from './input-profile.js';
import {
  DPAD_BUTTONS,
  DPAD_DIRECTIONS,
  FACE_BUTTONS,
  FACE_DIRECTIONS,
  PHYSICAL_BINDINGS,
  STICK_AXES,
  defaultGamepadMapping,
  normalizeDiagonal,
  active,
  deadZone,
  sameActions,
  neutralActions,
  type ActionKinds,
  type DirectionalButtons,
  type GamepadBinding,
  type GamepadMapping,
  type PhysicalBinding,
  type StickAxis,
} from './gamepad-mapping.js';

export type { StandardPad } from './input-profile.js';
export {
  DEFAULT_GAMEPAD_BUTTONS,
  defaultGamepadMapping,
  type ActionKinds,
  type GamepadMapping,
} from './gamepad-mapping.js';

export {
  HOST_BUTTONS,
  hostBindingSchema,
  hostButtonSchema,
  type HostBinding,
  type HostButton,
} from '@ogm/contracts/input';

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
  onConnection?: (pads: readonly ClaimedPad[]) => void;
  onSystemButton?: (button: GamepadSystemButton, playerIndex: number, input: GamepadSystemInput) => void;
}

export class GamepadPoller {
  lastInputAt = -Infinity;

  private readonly frameCallbacks = new Set<FrameCallback>();
  private readonly snapshotCallbacks = new Set<SnapshotCallback>();
  private readonly claims = new Map<number, ClaimedPad>();
  private readonly newClaims = new Set<number>();
  private readonly systemHeld = new Map<number, Set<HostButton>>();
  private readonly blocked = new Map<number, Set<PhysicalBinding>>();
  private readonly previous = new Map<number, { actions: Record<string, ActionValue>; sentAt: number }>();
  private readonly captureGroup: CaptureGroup;
  private readonly ownerDocument: Document | undefined;
  private readonly getGamepads: () => readonly (StandardPad | null)[];
  private readonly raf: (callback: FrameRequestCallback) => number;
  private readonly cancelRaf: (handle: number) => void;
  private readonly now: () => number;
  private mapping: GamepadMapping = {};
  private mappedBindings = new Set<GamepadBinding>();
  private analogButtonIndices = new Set<number>();
  private actions: ActionKinds = {};
  private systemButtons: { pause: readonly HostButton[]; back?: HostButton } = { pause: ['start'], back: 'select' };
  private systemBack: HostButton | undefined = 'select';
  private mode: 'play' | 'edit' = 'play';
  private continuous = false;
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

  setMapping(
    mapping: GamepadMapping | undefined,
    actions: ActionKinds,
    contextChanged = false,
    fillMissing = true,
    continuous = false,
  ): void {
    const nextMapping = fillMissing ? defaultGamepadMapping(actions, mapping) : (Object.create(null) as GamepadMapping);
    if (!fillMissing) {
      for (const [action, binding] of Object.entries(mapping ?? {})) {
        if (Object.hasOwn(actions, action)) nextMapping[action] = binding;
      }
    }
    if (
      !contextChanged &&
      continuous === this.continuous &&
      JSON.stringify(this.actions) === JSON.stringify(actions) &&
      JSON.stringify(this.mapping) === JSON.stringify(nextMapping)
    )
      return;
    const nextBindings = new Set(Object.values(nextMapping));
    const { back } = this.systemButtons;
    const restoresSystemBack = back && this.mappedBindings.has(back) && !nextBindings.has(back);
    if (contextChanged || this.claims.size > 0) {
      // A layout can change between polls. Sample the physical inputs at the transition.
      for (const pad of this.getGamepads()) {
        // A new claim can select the profile before its first input ever reaches the game.
        if (pad?.connected && !this.newClaims.has(pad.index) && (contextChanged || this.claims.has(pad.index))) {
          this.updatePhysicalBlocks(pad);
          // A system-owned Back is edge-tracked on its own, so a held press here must not hide a later fresh one.
          if (back && !nextBindings.has(back)) this.blocked.get(pad.index)?.delete(back);
          if (restoresSystemBack) this.sampleSystemBack(pad, back);
        }
      }
    }
    this.releasePrevious();
    this.actions = actions;
    this.mapping = nextMapping;
    this.continuous = continuous;
    this.mappedBindings = nextBindings;
    this.analogButtonIndices = new Set(
      Object.entries(actions)
        .filter(([, kind]) => kind === 'axis')
        .map(([action]) => HOST_BUTTONS.findIndex((button) => button === nextMapping[action]))
        .filter((index) => index >= 0),
    );
    this.updateSystemBack();
  }

  setSystemButtons(spec: { pause: readonly HostButton[]; back?: HostButton }): void {
    this.systemButtons = spec;
    this.updateSystemBack();
  }

  private updateSystemBack(): void {
    const back = this.systemButtons.back;
    this.systemBack = back && !this.mappedBindings.has(back) ? back : undefined;
  }

  /** Release the previous context before a physical button can acquire a new meaning. */
  private releasePrevious(): void {
    for (const [playerIndex, previous] of this.previous) {
      const neutral = neutralActions(previous.actions);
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

  /** A startup dialog may need the controller profile before a button press claims a player. */
  primaryPadId(): string | undefined {
    return this.claims.values().next().value?.id ?? this.getGamepads().find((pad) => pad?.connected)?.id;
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
      if (pad?.connected) callback(this.snapshot(pad, this.claims.get(pad.index)?.playerIndex ?? 0), false);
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
    let connectionsChanged = false;
    for (const pad of this.getGamepads()) {
      if (!pad?.connected) continue;
      if (claimHeldPads && !this.claims.has(pad.index)) {
        const held = Object.entries(this.actions).some(([action, kind]) => {
          const binding = this.mapping[action];
          return binding && this.mappedBindingActive(pad, binding, kind);
        });
        if ((held || this.hasButtonInput(pad)) && this.claim(pad)) connectionsChanged = true;
      }
      this.updatePhysicalBlocks(pad, PHYSICAL_BINDINGS);
      if (this.claims.has(pad.index)) this.readSystemEdges(pad);
    }
    if (connectionsChanged) this.reportConnections();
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
        const actions = neutralActions(previous.actions);
        if (this.continuous || !sameActions(previous.actions, actions)) {
          const frame: ActionFrame = {
            playerIndex,
            tick: Math.max(0, Math.floor(at)),
            source: 'gamepad',
            browserGamepad: { deviceIndex, bindings: { ...this.mapping }, sampledAt },
            actions,
            ...(this.continuous ? { cancelPending: true } : {}),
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
      if (capture) {
        if (capture.poller === this && this.captureGroup.capture === capture) {
          if (this.hasButtonInput(pad)) this.options.onActivity?.(at);
          capture.callback(this.snapshot(pad, this.claims.get(pad.index)?.playerIndex ?? 0), true);
        }
        continue;
      }
      this.releaseInactiveBindings(pad);
      const stickUsed = this.continuous && pad.axes.slice(0, 2).some((value) => Math.abs(value) > 0.15);
      if (!this.claims.has(pad.index) && (this.hasButtonInput(pad) || stickUsed) && this.claim(pad))
        connectionsChanged = true;
    }
    if (connectionsChanged) this.reportConnections();
    // A control that dismisses the dialog still belongs to it for this whole sample.
    if (capture || this.captureGroup.capture) return;
    for (const pad of pads) {
      if (!pad?.connected) continue;
      const claim = this.claims.get(pad.index);
      if (!claim) continue;
      const { playerIndex } = claim;
      const snapshot = this.snapshot(pad, playerIndex);
      if (this.hasButtonInput(pad) || pad.axes.some((value) => Math.abs(value) > 0.15)) {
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
      if (!this.continuous && previous && sameActions(previous.actions, actions) && at - previous.sentAt < 250)
        continue;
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
        this.newClaims.add(pad.index);
        return true;
      }
    }
    return false;
  }

  private reportConnections(): void {
    try {
      this.options.onConnection?.([...this.claims.values()]);
    } finally {
      this.newClaims.clear();
    }
  }

  private readSystemEdges(pad: StandardPad, playerIndex?: number): void {
    const receive = this.options.onSystemButton;
    if (!receive) return;
    const { pause } = this.systemButtons;
    const systemBack = this.systemBack;
    const previous = this.systemHeld.get(pad.index);
    const held = new Set(HOST_BUTTONS.filter((_, index) => pad.buttons[index]?.pressed));
    this.systemHeld.set(pad.index, held);
    if (playerIndex === undefined || this.mode !== 'play') return;
    const blocked = this.blocked.get(pad.index);
    const pressed = (button: HostButton) => held.has(button) && !previous?.has(button) && !blocked?.has(button);
    const pauseButton = pause.find(pressed);
    if (pauseButton) receive('pause', playerIndex, { deviceIndex: pad.index, button: pauseButton });
    if (systemBack && pressed(systemBack)) {
      // The callback can immediately turn Back into a game binding.
      const nowBlocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
      nowBlocked.add(systemBack);
      this.blocked.set(pad.index, nowBlocked);
      receive('back', playerIndex, { deviceIndex: pad.index, button: systemBack });
    }
  }

  private sampleSystemBack(pad: StandardPad, back: HostButton): void {
    if (!this.options.onSystemButton) return;
    const held = this.systemHeld.get(pad.index) ?? new Set<HostButton>();
    if (pad.buttons[HOST_BUTTONS.indexOf(back)]?.pressed) held.add(back);
    else held.delete(back);
    this.systemHeld.set(pad.index, held);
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

  private updatePhysicalBlocks(pad: StandardPad, bindings: readonly PhysicalBinding[] = PHYSICAL_BINDINGS): void {
    const blocked = this.blocked.get(pad.index) ?? new Set<PhysicalBinding>();
    for (const binding of bindings) {
      if (this.bindingActive(pad, binding)) blocked.add(binding);
      else blocked.delete(binding);
    }
    if (blocked.size) this.blocked.set(pad.index, blocked);
    else this.blocked.delete(pad.index);
  }

  private mappedBindingActive(pad: StandardPad, binding: GamepadBinding, kind: ActionKinds[string]): boolean {
    if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (binding === 'faceDiamond') return FACE_DIRECTIONS.some((direction) => this.bindingActive(pad, direction));
    if (binding === 'shoulders') return this.bindingActive(pad, 'l1') || this.bindingActive(pad, 'r1');
    if (Object.hasOwn(DPAD_BUTTONS, binding)) return this.bindingActive(pad, binding);
    return active(this.readBinding(pad, binding, kind));
  }

  private bindingActive(pad: StandardPad, binding: PhysicalBinding): boolean {
    if (Object.hasOwn(STICK_AXES, binding)) {
      const axis = STICK_AXES[binding as StickAxis];
      return deadZone(pad.axes[axis] ?? 0) !== 0;
    }
    const button = pad.buttons[HOST_BUTTONS.indexOf(binding as HostButton)];
    return button !== undefined && (button.pressed || button.value !== 0);
  }

  private readBinding(
    pad: StandardPad,
    binding: GamepadBinding,
    kind: ActionKinds[string],
    blocked?: ReadonlySet<PhysicalBinding>,
  ): ActionValue {
    if (binding === 'leftStick' || binding === 'rightStick') {
      const offset = STICK_AXES[binding];
      const analogBlocked = blocked?.has(binding) || (kind !== 'axis' && blocked?.has(`${binding}Y`));
      let vector = analogBlocked
        ? { x: 0, y: 0 }
        : { x: deadZone(pad.axes[offset] ?? 0), y: deadZone(pad.axes[offset + 1] ?? 0) };
      if (binding === 'leftStick' && !this.mappedBindings.has('dpad')) {
        const dpad = normalizeDiagonal(this.directionalVector(pad, DPAD_BUTTONS, blocked, this.mappedBindings));
        if (Math.hypot(dpad.x, dpad.y) > Math.hypot(vector.x, vector.y)) vector = dpad;
      }
      return kind === 'axis' ? vector.x : vector;
    }
    if (binding === 'dpad') return this.directionalVector(pad, DPAD_BUTTONS, blocked, this.mappedBindings);
    if (binding === 'faceDiamond') return normalizeDiagonal(this.directionalVector(pad, FACE_BUTTONS, blocked));
    if (binding === 'shoulders') {
      const left = blocked?.has('l1') ? 0 : (pad.buttons[HOST_BUTTONS.indexOf('l1')]?.value ?? 0);
      const right = blocked?.has('r1') ? 0 : (pad.buttons[HOST_BUTTONS.indexOf('r1')]?.value ?? 0);
      return kind === 'axis' ? right - left : false;
    }
    const button = blocked?.has(binding) ? undefined : pad.buttons[HOST_BUTTONS.indexOf(binding)];
    return kind === 'axis' ? (button?.value ?? 0) : (button?.pressed ?? false);
  }

  private directionalVector(
    pad: StandardPad,
    { up, down, left, right }: DirectionalButtons,
    blocked?: ReadonlySet<PhysicalBinding>,
    reserved?: ReadonlySet<GamepadBinding>,
  ): { x: number; y: number } {
    const pressed = (button: HostButton) =>
      Number(
        !blocked?.has(button) &&
          !reserved?.has(button) &&
          (pad.buttons[HOST_BUTTONS.indexOf(button)]?.pressed ?? false),
      );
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

  private hasButtonInput(pad: StandardPad): boolean {
    // Slight analog travel held over from before a dialog closed or the layout changed is drift, not a claim.
    const blocked = this.blocked.get(pad.index);
    return pad.buttons.some(
      (button, index) =>
        button.pressed ||
        button.value > 0.5 ||
        (button.value > 0 && this.analogButtonIndices.has(index) && !blocked?.has(HOST_BUTTONS[index] as HostButton)),
    );
  }
}
