import type { ActionValue, MenuPad } from '@ogm/contracts/input';

import type { MenuDirection } from './navigate.js';

export const STICK_THRESHOLD = 0.5;
export const PAD_DIRECTIONS = { up: 12, down: 13, left: 14, right: 15 } as const;
export const PAD_BUTTONS = {
  south: 0,
  east: 1,
  west: 2,
  north: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  ...PAD_DIRECTIONS,
  menu: 16,
} as const;
// Older host frames name the same physical buttons by their Xbox labels.
export const LEGACY_PAD_BUTTONS = new Map([
  ['a', 'south'],
  ['b', 'east'],
  ['x', 'west'],
  ['y', 'north'],
  ['lb', 'l1'],
  ['rb', 'r1'],
  ['lt', 'l2'],
  ['rt', 'r2'],
]);

export type Edge = { confirm: boolean; back: boolean; direction: MenuDirection | null };
export type MenuPress = 'confirm' | 'back' | MenuDirection;
export type PhysicalPress = true | MenuDirection;

/** Presses of one pad a DOM menu already acted on by reading it itself, by physical binding. */
export type HeldPad = {
  pressedAt: number;
  presses: Map<string, { press: PhysicalPress; releasedAt?: number }>;
};

export function directionOf(x: number, y: number): MenuDirection | null {
  if (Math.max(Math.abs(x), Math.abs(y)) < STICK_THRESHOLD) return null;
  // Host sticks and pads report y growing downward.
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left';
  return y > 0 ? 'down' : 'up';
}

export function unmappedMenuPress(binding: string, press: PhysicalPress): MenuPress | undefined {
  if (binding === 'south') return 'confirm';
  if (binding === 'east') return 'back';
  if (press !== true && (binding === 'dpad' || binding === 'leftStick')) return press;
  return undefined;
}

export function holdsPress(edge: Edge, press: MenuPress): boolean {
  return press === 'confirm' || press === 'back' ? edge[press] : edge.direction === press;
}

export function pressed(value: ActionValue | undefined): boolean {
  return value === true || (typeof value === 'number' && value > STICK_THRESHOLD);
}

/** The host's own reading of the pad's menu buttons: it names no action, so it works on every control layout. */
export function menuPadEdge(pad: MenuPad | undefined): Edge {
  const back = pad?.confirm === 'east' ? 'south' : 'east';
  return { confirm: pad?.[pad.confirm] ?? false, back: pad?.[back] ?? false, direction: pad?.direction ?? null };
}

const isMenuDirection = (binding: string) => binding === 'dpad' || binding === 'leftStick';

/** Whether that reading shows a binding as released; undefined for one it does not cover. */
export function menuPadReleased(pad: MenuPad | undefined, binding: string): boolean | undefined {
  if (binding === 'south' || binding === 'east') return !pad?.[binding];
  return isMenuDirection(binding) ? !pad?.direction : undefined;
}

/** The pad was let go and pressed again between two readings: forget the old press. */
export function releaseMenuPad(edge: Edge, pad: MenuPad, binding: string): void {
  if (binding === pad.confirm) edge.confirm = false;
  else if (binding === 'south' || binding === 'east') edge.back = false;
  else if (isMenuDirection(binding)) edge.direction = null;
}

/** Whether a press in that reading is one the menu already took from the pad itself. */
export function menuPadHeld(pad: MenuPad, held: HeldPad, press: MenuPress): boolean {
  if (press === 'confirm') return held.presses.has(pad.confirm);
  if (press === 'back') return held.presses.has(pad.confirm === 'east' ? 'south' : 'east');
  return [...held.presses].some(([binding, state]) => isMenuDirection(binding) && state.press === press);
}
