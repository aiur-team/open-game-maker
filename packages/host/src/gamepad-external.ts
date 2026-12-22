import type { HostBinding } from '@ogm/contracts/input';

import type { ActionKinds, GamepadBinding } from './gamepad-mapping.js';
import type { StandardPad } from './input-profile.js';

export const STICKS = ['leftStick', 'rightStick'] as const;
export type Stick = (typeof STICKS)[number];
export const EXTERNAL_AXES = {
  leftStickX: { index: 0, stick: 'leftStick' },
  leftStickY: { index: 1, stick: 'leftStick' },
  rightStickX: { index: 2, stick: 'rightStick' },
  rightStickY: { index: 3, stick: 'rightStick' },
} as const;
export type ExternalAxis = keyof typeof EXTERNAL_AXES;
export type PollBinding = GamepadBinding | ExternalAxis;
export type ExternalGamepadMapping = Record<string, PollBinding>;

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

export function isExternalAxis(binding: string): binding is ExternalAxis {
  return Object.hasOwn(EXTERNAL_AXES, binding);
}

export function externalPadBinding(kind: ActionKinds[string], alias: unknown): PollBinding | undefined {
  if (typeof alias !== 'string') return undefined;
  if (kind === 'stick') return alias === 'leftStick' || alias === 'rightStick' || alias === 'dpad' ? alias : undefined;
  if (kind === 'axis' && isExternalAxis(alias)) return alias;
  if (Object.hasOwn(EXTERNAL_BUTTONS, alias)) return EXTERNAL_BUTTONS[alias as keyof typeof EXTERNAL_BUTTONS];
  return undefined;
}

export function externalPadOverride(kind: ActionKinds[string], binding?: HostBinding): HostBinding | undefined {
  if (binding === 'leftStick' || binding === 'rightStick') return kind === 'button' ? undefined : binding;
  if (binding === 'dpad' || binding === 'faceDiamond') return kind === 'stick' ? binding : undefined;
  return kind === 'stick' ? undefined : binding;
}

function stickForBinding(binding: PollBinding): Stick | undefined {
  if (isExternalAxis(binding)) return EXTERNAL_AXES[binding].stick;
  return binding === 'leftStick' || binding === 'rightStick' ? binding : undefined;
}

export function stickActionKinds(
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

export function readAxis(pad: StandardPad, binding: ExternalAxis): number {
  const value = pad.axes[EXTERNAL_AXES[binding].index] ?? 0;
  return Math.abs(value) < 0.15 ? 0 : value;
}

/** A button-only remap must not turn an unchanged analog binding into a whole-stick hold. */
export function stickMappingChanged(
  stick: Stick,
  previous: ExternalGamepadMapping,
  previousActions: ActionKinds,
  next: ExternalGamepadMapping,
  nextActions: ActionKinds,
): boolean {
  const usesStick = (mapping: ExternalGamepadMapping, actions: ActionKinds, action: string) => {
    const binding = mapping[action];
    const kind = actions[action];
    return binding !== undefined && (kind === 'axis' || kind === 'stick') && stickForBinding(binding) === stick;
  };
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])].some((action) => {
    const wasMapped = usesStick(previous, previousActions, action);
    const isMapped = usesStick(next, nextActions, action);
    return (
      wasMapped !== isMapped ||
      (wasMapped && (previous[action] !== next[action] || previousActions[action] !== nextActions[action]))
    );
  });
}
