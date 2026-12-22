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
export const MAX_TEXT_ENTRY_LENGTH = 256;
// JSON Schema maxLength counts code points. Zod's string.max counts UTF-16 code units.
const textEntryStringSchema = z
  .string()
  .refine((value) => value.length <= 2 * MAX_TEXT_ENTRY_LENGTH && [...value].length <= MAX_TEXT_ENTRY_LENGTH, {
    message: `Text entry accepts at most ${MAX_TEXT_ENTRY_LENGTH} characters`,
  });
const textEntryLength = { maxLength: MAX_TEXT_ENTRY_LENGTH };
export const textEntryValueSchema = textEntryStringSchema.meta(textEntryLength);
export const textEntryOptionsSchema = z.looseObject({
  kind: textEntryKindSchema,
  maxLength: z.number().int().min(1).max(MAX_TEXT_ENTRY_LENGTH),
  charset: textEntryStringSchema.min(1).meta(textEntryLength).optional(),
  initial: textEntryValueSchema.optional(),
  /**
   * Replaces the kind's own heading, so a game that asks for several names can say whose name this is. One that does not
   * fit is ignored: the player can still type the name.
   */
  title: z.string().trim().min(1).max(60).optional().catch(undefined),
});
export type TextEntryOptions = Pick<
  z.infer<typeof textEntryOptionsSchema>,
  'kind' | 'maxLength' | 'charset' | 'initial' | 'title'
>;
