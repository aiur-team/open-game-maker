import { MAX_PLAYERS, type ActionFrame, type ActionValue, type HostBinding } from '@ogm/contracts/input';

import {
  DPAD_DIRECTIONS,
  bindingActive,
  defaultGamepadMapping,
  dpadDirectionActive,
  isActionActive,
  isDpadDirection,
  mapGamepadActions,
  neutralActions,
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
export {
  DEFAULT_GAMEPAD_BUTTONS,
  defaultGamepadMapping,
  type ActionKinds,
  type GamepadMapping,
} from './gamepad-mapping.js';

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
  private mapping: GamepadMapping = {};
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
    const nextMapping = { ...defaultGamepadMapping(actions), ...mapping };
    if (
      !contextChanged &&
      JSON.stringify(this.actions) === JSON.stringify(actions) &&
      JSON.stringify(this.mapping) === JSON.stringify(nextMapping)
    )
      return;
    if (contextChanged || this.claims.size > 0) {
      // Layout messages can arrive between polls. Sample the directions held at the transition.
      for (const pad of Array.from(this.getGamepads())) {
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
      const neutral = neutralActions(previous.actions);
      for (const [action, value] of Object.entries(previous.actions)) {
        const binding = this.mapping[action];
        const kind = this.actions[action];
        if (binding && binding !== 'dpad' && !isDpadDirection(binding) && kind && isActionActive(value)) {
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
          return binding && bindingActive(pad, binding, kind);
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
          if (binding && binding !== 'dpad' && !isDpadDirection(binding) && bindingActive(pad, binding, kind)) {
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
        const actions = neutralActions(previous.actions);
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
      this.releaseInactiveBindings(pad);
      const actions = mapGamepadActions(pad, this.mapping, this.actions, this.blocked.get(pad.index));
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

  private releaseInactiveBindings(pad: Gamepad): void {
    const blocked = this.blocked.get(pad.index);
    for (const [binding, kinds] of blocked ?? []) {
      const previousActive = [...kinds].some((kind) => bindingActive(pad, binding, kind));
      const currentActive = Object.entries(this.actions).some(
        ([action, kind]) => this.mapping[action] === binding && bindingActive(pad, binding, kind),
      );
      if (!previousActive && !currentActive) blocked!.delete(binding);
    }
  }

  private blockBinding(deviceIndex: number, binding: HostBinding, kind: ActionKinds[string]): void {
    const blocked = this.blocked.get(deviceIndex) ?? new Map<HostBinding, Set<ActionKinds[string]>>();
    const kinds = blocked.get(binding) ?? new Set<ActionKinds[string]>();
    kinds.add(kind);
    blocked.set(binding, kinds);
    this.blocked.set(deviceIndex, blocked);
  }

  private updateDpadBlocks(pad: Gamepad): void {
    const blocked = this.blocked.get(pad.index);
    for (const direction of DPAD_DIRECTIONS) {
      if (dpadDirectionActive(pad, direction)) this.blockBinding(pad.index, direction, 'button');
      else blocked?.delete(direction);
    }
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

  private sameActions(left: Record<string, ActionValue>, right: Record<string, ActionValue>): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
  }
}
