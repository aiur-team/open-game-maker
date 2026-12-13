import type { GameManifest } from '@ogm/contracts/game';
import { HOST_BUTTONS, type HostBinding, type HostButton } from '@ogm/contracts/input';

export type GamepadMapping = Record<string, HostBinding>;
export type ActionKinds = GameManifest['inputs']['actions'];
export const DEFAULT_GAMEPAD_BUTTONS = ['south', 'west', 'east', 'north', 'l1', 'r1'] as const;

export type DirectionalButtons = { up: HostButton; down: HostButton; left: HostButton; right: HostButton };
export const DPAD_BUTTONS = { up: 'up', down: 'down', left: 'left', right: 'right' } as const;
export const FACE_BUTTONS = { up: 'north', down: 'south', left: 'west', right: 'east' } as const;
export const DPAD_DIRECTIONS: readonly HostButton[] = Object.values(DPAD_BUTTONS);
export const FACE_DIRECTIONS = Object.values(FACE_BUTTONS);

// Track each physical axis so a horizontal-only binding can recover independently.
export const STICK_AXES = { leftStick: 0, leftStickY: 1, rightStick: 2, rightStickY: 3 } as const;
export type StickAxis = keyof typeof STICK_AXES;
export type PhysicalBinding = HostButton | StickAxis;
export const PHYSICAL_BINDINGS: PhysicalBinding[] = [...(Object.keys(STICK_AXES) as StickAxis[]), ...HOST_BUTTONS];

export function normalizeDiagonal({ x, y }: { x: number; y: number }): { x: number; y: number } {
  return x && y ? { x: x * Math.SQRT1_2, y: y * Math.SQRT1_2 } : { x, y };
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
