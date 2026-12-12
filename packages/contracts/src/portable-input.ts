import { z } from 'zod';

import { hostButtonSchema, type HostButton } from './input.js';

export const RESERVED_HOST_BUTTONS: readonly HostButton[] = ['start', 'menu'];
const hostButtonAliases = new Map<string, HostButton>([
  ['a', 'south'],
  ['b', 'east'],
  ['x', 'west'],
  ['y', 'north'],
  ['lb', 'l1'],
  ['rb', 'r1'],
  ['lt', 'l2'],
  ['rt', 'r2'],
]);

/** Legacy controller maps may use aliases. Portable manifests declare positions directly. */
export function resolveHostButton(button: string): HostButton | undefined {
  return hostButtonAliases.get(button) ?? hostButtonSchema.safeParse(button).data;
}

export const portablePadButtonSchema = hostButtonSchema.extract([
  'south',
  'east',
  'west',
  'north',
  'l1',
  'r1',
  'l2',
  'r2',
  'select',
  'up',
  'down',
  'left',
  'right',
]);

const padMinButtons = [
  'up',
  'down',
  'left',
  'right',
  'south',
  'east',
  'west',
  'north',
  'l1',
  'r1',
  'select',
  'start',
] as const;

export const PAD_INPUT_SETS = {
  'pad-min': { buttons: padMinButtons, optionalButtons: ['l2', 'r2'], sticks: [] },
  'pad-full': { buttons: [...padMinButtons, 'l2', 'r2', 'l3', 'r3'], optionalButtons: [], sticks: ['left', 'right'] },
} as const satisfies Record<
  string,
  { buttons: readonly HostButton[]; optionalButtons: readonly HostButton[]; sticks: readonly ('left' | 'right')[] }
>;

export const portableInputSetSchema = z.enum(['touch', 'keyboard', 'pad-min', 'pad-full']);

export const textEntryKindSchema = z.enum(['initials', 'name', 'code']);
