import { HOST_BUTTONS, type ActionFrame, type ActionValue, type HostButton, type MenuPad } from '@ogm/contracts/input';
import type { GamepadPoller } from './gamepad.js';
import type { StandardPad } from './input-profile.js';
import type { DirectionalButtons, GamepadBinding, PhysicalBinding } from './gamepad-mapping.js';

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
export type FrameCallback = (frame: ActionFrame) => void;
export type SnapshotCallback = (snapshot: PadSnapshot) => void;
export type SnapshotCapture = (snapshot: PadSnapshot, armed: boolean) => void;
export type ActiveCapture = { poller: GamepadPoller; callback: SnapshotCapture };
export type CaptureGroup = { pollers: Set<GamepadPoller>; capture?: ActiveCapture };
export const documentCaptures = new WeakMap<Document, CaptureGroup>();

export interface GamepadPollerOptions {
  document?: Document;
  getGamepads?: () => readonly (StandardPad | null)[];
  raf?: (callback: FrameRequestCallback) => number;
  cancelRaf?: (handle: number) => void;
  now?: () => number;
  /** True while a window of the app lies over the game. The game then hears only Start and Select, as system buttons. */
  appHasPad?: () => boolean;
  onActivity?: (at: number, fresh: boolean) => void;
  onConnection?: (pads: readonly ClaimedPad[]) => void;
  onSystemButton?: (button: GamepadSystemButton, playerIndex: number, input: GamepadSystemInput) => void;
}

export function browserGamepads(view: Window): readonly (StandardPad | null)[] {
  try {
    return view.navigator.getGamepads?.() ?? [];
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'SecurityError') return [];
    throw error;
  }
}

export function padSnapshot(pad: StandardPad, playerIndex: number): PadSnapshot {
  return {
    playerIndex,
    deviceIndex: pad.index,
    buttons: pad.buttons.map((button) => button.value),
    axes: [...pad.axes],
    timestamp: pad.timestamp,
  };
}

export function directionalVector(
  pad: StandardPad,
  { up, down, left, right }: DirectionalButtons,
  blocked?: ReadonlySet<PhysicalBinding>,
  reserved?: ReadonlySet<GamepadBinding>,
): { x: number; y: number } {
  const pressed = (button: HostButton) =>
    Number(
      !blocked?.has(button) && !reserved?.has(button) && (pad.buttons[HOST_BUTTONS.indexOf(button)]?.pressed ?? false),
    );
  return { x: pressed(right) - pressed(left), y: pressed(down) - pressed(up) };
}

export function sampleSystemBack(systemHeld: Map<number, Set<HostButton>>, pad: StandardPad, back: HostButton): void {
  const held = systemHeld.get(pad.index) ?? new Set<HostButton>();
  if (pad.buttons[HOST_BUTTONS.indexOf(back)]?.pressed) held.add(back);
  else held.delete(back);
  systemHeld.set(pad.index, held);
}

export function neutralActions(actions: Record<string, ActionValue>): Record<string, ActionValue> {
  return Object.fromEntries(
    Object.entries(actions).map(([action, value]) => [
      action,
      typeof value === 'boolean' ? false : typeof value === 'number' ? 0 : { x: 0, y: 0 },
    ]),
  );
}

export function isActive(value: ActionValue): boolean {
  return typeof value === 'boolean' ? value : typeof value === 'number' ? value !== 0 : value.x !== 0 || value.y !== 0;
}

export function sameActions(left: Record<string, ActionValue>, right: Record<string, ActionValue>): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export type PadInput = { actions: Record<string, ActionValue>; menuPad?: MenuPad | undefined };
export type SentInput = PadInput & { sentAt: number };

export function sameInput(left: PadInput, right: PadInput): boolean {
  return sameActions(left.actions, right.actions) && JSON.stringify(left.menuPad) === JSON.stringify(right.menuPad);
}

export function padFrame(
  playerIndex: number,
  at: number,
  browserGamepad: ActionFrame['browserGamepad'],
  { actions, menuPad }: PadInput,
): ActionFrame {
  const tick = Math.max(0, Math.floor(at));
  const device = browserGamepad && { browserGamepad };
  return { playerIndex, tick, source: 'gamepad', ...device, ...(menuPad && { menuPad }), actions };
}
