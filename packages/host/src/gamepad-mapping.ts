import type { GameManifest } from '@ogm/contracts/game';
import { HOST_BUTTONS, type ActionValue, type HostBinding } from '@ogm/contracts/input';

export type GamepadMapping = Record<string, HostBinding>;
export type ActionKinds = GameManifest['inputs']['actions'];

export const DEFAULT_GAMEPAD_BUTTONS = ['south', 'west', 'east', 'north', 'l1', 'r1'] as const;

const DPAD_BUTTONS = {
  up: HOST_BUTTONS.indexOf('up'),
  down: HOST_BUTTONS.indexOf('down'),
  left: HOST_BUTTONS.indexOf('left'),
  right: HOST_BUTTONS.indexOf('right'),
};
type DpadDirection = keyof typeof DPAD_BUTTONS;
export const DPAD_DIRECTIONS = Object.keys(DPAD_BUTTONS) as DpadDirection[];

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

export function mapGamepadActions(
  pad: Gamepad,
  mapping: GamepadMapping,
  actions: ActionKinds,
  blocked?: ReadonlyMap<HostBinding, unknown>,
): Record<string, ActionValue> {
  const values: Record<string, ActionValue> = Object.create(null) as Record<string, ActionValue>;
  for (const [action, kind] of Object.entries(actions)) {
    const binding = mapping[action];
    if (!binding) continue;
    const value = readBinding(pad, binding, kind, blocked);
    values[action] = blocked?.has(binding) ? neutralActionValue(value) : value;
  }
  return values;
}

export function isDpadDirection(binding: HostBinding): binding is DpadDirection {
  return Object.hasOwn(DPAD_BUTTONS, binding);
}

export function dpadDirectionActive(pad: Gamepad, direction: DpadDirection): boolean {
  const button = pad.buttons[DPAD_BUTTONS[direction]];
  return button !== undefined && (button.pressed || button.value !== 0);
}

export function bindingActive(pad: Gamepad, binding: HostBinding, kind: ActionKinds[string]): boolean {
  if (binding === 'dpad') return DPAD_DIRECTIONS.some((direction) => dpadDirectionActive(pad, direction));
  if (isDpadDirection(binding)) return dpadDirectionActive(pad, binding);
  return isActionActive(readBinding(pad, binding, kind));
}

export function isActionActive(value: ActionValue): boolean {
  return typeof value === 'boolean' ? value : typeof value === 'number' ? value !== 0 : value.x !== 0 || value.y !== 0;
}

export function neutralActions(actions: Record<string, ActionValue>): Record<string, ActionValue> {
  return Object.fromEntries(Object.entries(actions).map(([action, value]) => [action, neutralActionValue(value)]));
}

function readBinding(
  pad: Gamepad,
  binding: HostBinding,
  kind: ActionKinds[string],
  blocked?: ReadonlyMap<HostBinding, unknown>,
): ActionValue {
  if (binding === 'leftStick' || binding === 'rightStick') {
    const offset = binding === 'leftStick' ? 0 : 2;
    const x = deadZone(pad.axes[offset] ?? 0);
    const y = deadZone(pad.axes[offset + 1] ?? 0);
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

function deadZone(value: number): number {
  return Math.abs(value) < 0.15 ? 0 : value;
}

function neutralActionValue(value: ActionValue): ActionValue {
  return typeof value === 'boolean' ? false : typeof value === 'number' ? 0 : { x: 0, y: 0 };
}
