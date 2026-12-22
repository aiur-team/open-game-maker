import type { ActionFrame } from '@ogm/contracts';

import type { KeyBinding } from '../shim-core/web/keys.js';
import { STICK_DEADZONE, stickDirections } from '../shim-core/web/stick.js';
import type { EmscriptenPrebuiltConfigV1 } from './config.js';

type Input = EmscriptenPrebuiltConfigV1['input'];
export const stickKeyDirections = ['up', 'down', 'left', 'right'] as const;

/** One engine key per button and four per stick, named `<action>.<direction>`. */
export function prebuiltKeys(input: Input): (KeyBinding & { keyCode: number })[] {
  return Object.entries(input).flatMap(([action, binding]) => {
    if (binding.kind === 'key') return [{ ...binding, action, preserveCode: true }];
    return stickKeyDirections.map((direction) => ({
      ...binding[direction],
      action: `${action}.${direction}`,
      preserveCode: true,
    }));
  });
}

/** Whether an action value is a press: a button that is down, or a stick pushed far enough to hold a direction. */
export function isPress(value: unknown): boolean {
  if (!value || typeof value !== 'object') return value === true;
  const { x, y } = value as { x: number; y: number };
  return Math.hypot(x, y) >= STICK_DEADZONE;
}

/** Which of those keys the given action values hold or release. */
export function heldKeys(input: Input, actions: ActionFrame['actions']): Record<string, boolean> {
  const held: Record<string, boolean> = {};
  for (const [action, value] of Object.entries(actions)) {
    if (!Object.hasOwn(input, action)) continue;
    if (input[action]!.kind === 'key') {
      held[action] = value === true;
      continue;
    }
    const directions = stickDirections(typeof value === 'object' ? value : { x: 0, y: 0 });
    for (const direction of stickKeyDirections) held[`${action}.${direction}`] = directions[direction];
  }
  return held;
}
