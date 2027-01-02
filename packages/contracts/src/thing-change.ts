import { z } from 'zod';

import { ContextToken } from './editor-context.js';
import type { Settable } from './editor-change.js';

const Mark = z.number().int().min(1).max(12);
const Tint = z.string().regex(/^#[0-9a-f]{6}$/u);

/**
 * Which placed things a step is for: the ones the person selected (their marks in the editor context), every one of a
 * kind, every one with a tag, or the one the person still has to tap.
 */
const Who = z.union([
  z.strictObject({ marks: z.array(Mark).min(1).max(12) }),
  z.strictObject({ kind: ContextToken }),
  z.strictObject({ tag: z.string().min(1).max(32) }),
  /** The one to tap, one of a kind when they named it. */
  z.strictObject({ ask: z.literal(true), kind: ContextToken.optional() }),
]);
export type ThingWho = z.output<typeof Who>;

const Value = z
  .strictObject({
    /** A field of the thing's chip, or `size`. */
    field: ContextToken,
    to: z.union([z.number().finite(), z.boolean(), z.string().max(200)]).optional(),
    times: z.number().min(0.1).max(10).optional(),
    add: z.number().finite().optional(),
  })
  .refine(({ to, times, add }) => [to, times, add].filter((part) => part !== undefined).length === 1, {
    message: 'exactly one of to, times and add',
  });

const ACTIONS = ['look', 'value', 'remove', 'copy', 'move', 'place'] as const;

/**
 * What the chat's answer wants of placed things, in the editor's own actions (#4482). A `place` can come without `who`
 * and without a spot: then the editor asks for one.
 */
export const ThingStep = z
  .strictObject({
    who: Who.optional(),
    look: z.strictObject({ tint: z.union([Tint, z.null()]) }).optional(),
    value: Value.optional(),
    remove: z.literal(true).optional(),
    copy: z.strictObject({ times: z.number().int().min(1).max(10) }).optional(),
    /** The things themselves go beside the marked thing of `near`. */
    move: z.literal(true).optional(),
    place: z.strictObject({ item: ContextToken }).optional(),
    /** Where copies, moved and new things go: beside one marked thing. */
    near: z.strictObject({ marks: z.array(Mark).length(1) }).optional(),
  })
  .refine((step) => ACTIONS.filter((action) => step[action] !== undefined).length === 1, 'exactly one action')
  .refine((step) => step.place !== undefined || step.who !== undefined, 'who, except for place')
  .refine((step) => step.move === undefined || step.near !== undefined, 'a move goes beside a marked thing');
export type ThingStep = z.output<typeof ThingStep>;
export type ThingAction = (typeof ACTIONS)[number];

export const thingAction = (step: ThingStep): ThingAction => ACTIONS.find((action) => step[action] !== undefined)!;

/** Whether a step of the chat's answer is for placed things rather than a setting. */
export const isThingStep = (step: object): step is ThingStep => !('control' in step);

/** A step as the chat keeps it: with a word for what it is for and, for marks, the ids they had when it was sent. */
export type OfferedThingStep = ThingStep & { label: string; ids?: string[]; nearId?: string };

/** What became of placed things: the ones changed, with the value they have now, and the ones left as they were. */
export const ChangedThings = z.strictObject({
  did: z.enum(ACTIONS),
  ids: z.array(ContextToken).max(200),
  field: ContextToken.optional(),
  to: z.union([z.number().finite(), z.boolean(), z.string().max(200), z.null()]).optional(),
  /** Locked, or without the field. */
  kept: z.array(ContextToken).max(200).optional(),
});
export type ChangedThings = z.output<typeof ChangedThings>;

/** A number moved as the step says; anything else only by `to`. */
export function nextThingValue(now: unknown, { to, times, add }: { to?: Settable; times?: number; add?: number }) {
  if (to !== undefined) return to;
  if (typeof now !== 'number') return undefined;
  return Number((now * (times ?? 1) + (add ?? 0)).toPrecision(12));
}
