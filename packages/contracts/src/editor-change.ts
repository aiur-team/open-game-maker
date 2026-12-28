import { z } from 'zod';

import { ContextToken } from './editor-context.js';
import type { ControlDecl, Widget } from './game-editor.js';

const Settable = z.union([z.number().finite(), z.boolean(), z.string().max(200)]);
/** What a setting can hold that the chat may change. */
export type Settable = z.output<typeof Settable>;

const Step = z
  .strictObject({
    control: ContextToken,
    to: Settable.optional(),
    times: z.number().min(0.1).max(10).optional(),
    add: z.number().finite().optional(),
  })
  .refine(({ to, times, add }) => [to, times, add].filter((part) => part !== undefined).length === 1, {
    message: 'exactly one of to, times and add',
  });
export type ChatStep = z.output<typeof Step>;

/** What the chat's answer wants of the game's settings. One wish for each setting, or it could be read two ways. */
export const ChatChange = z
  .array(Step)
  .min(1)
  .max(5)
  .refine((steps) => new Set(steps.map(({ control }) => control)).size === steps.length, 'one step for each setting');

/** A step as the chat keeps it: with the setting's label and the value it had when the message was sent. */
export type OfferedStep = ChatStep & { label: string; from: Settable };

/** The five steps, and what they can move along. */
export const MAX_CHANGED = 20;

/** What became of a setting. Both are the same where it was at its end already. */
export const ChangedValue = z.strictObject({
  control: ContextToken,
  from: Settable,
  to: Settable,
  /** Nobody asked for it: the game declares that it moves along (`below`). */
  tied: z.literal(true).optional(),
});
export type ChangedValue = z.output<typeof ChangedValue>;

/** Whether the chat may change this setting as it is. Colours of figures are in `chatSettingsOf`. */
export const isChatSetting = ({ scope, widget }: ControlDecl): boolean =>
  scope === 'global' &&
  (['slider', 'toggle', 'choice', 'color'].includes(widget.kind) ||
    (widget.kind === 'count' && widget.semantics === 'param'));

type Scale = { min: number; max: number; step?: number };

/** The nearest number the scale has. */
function onScale({ min, max, step }: Scale, wanted: number): number {
  const within = Math.min(max, Math.max(min, wanted));
  if (step === undefined) return within;
  const last = Math.floor((max - min) / step + 1e-9);
  return Number((min + Math.min(last, Math.round((within - min) / step)) * step).toPrecision(12));
}

/** More or less than `now`, by at least one step: "a bit faster" must be seen. At its end the value stays. */
function moved(scale: Scale, now: number, { times = 1, add = 0 }: ChatStep): number {
  if (scale.step === undefined && add) return onScale(scale, Number((now + add).toPrecision(12)));
  const wanted = now * times + add;
  const direction = Math.sign(wanted - now) || Math.sign(times - 1);
  const isFurther = (value: number) => (value - now) * direction > 0;
  const placed = onScale(scale, scale.step === undefined ? Number(wanted.toPrecision(3)) : wanted);
  if (isFurther(placed)) return placed;
  const next = onScale(scale, now + direction * (scale.step ?? (scale.max - scale.min) / 100));
  return isFurther(next) ? next : now;
}

/**
 * The value this step gives a setting that is at `now`: one the setting may have, or `now` where it cannot go further.
 * Nothing if the step does not fit the setting.
 */
export function nextValue(widget: Widget, now: unknown, step: ChatStep): Settable | undefined {
  const { to } = step;
  switch (widget.kind) {
    case 'slider':
    case 'count': {
      const scale = widget.kind === 'count' ? { min: widget.min, max: widget.max, step: 1 } : widget;
      if (to !== undefined) return typeof to === 'number' ? onScale(scale, to) : undefined;
      if (typeof now !== 'number') return undefined;
      // Below zero "more" can mean louder or deeper. Only a value or a difference says which.
      return step.times !== undefined && now < 0 ? undefined : moved(scale, now, step);
    }
    case 'toggle':
      return typeof to === 'boolean' ? to : undefined;
    case 'choice':
      return widget.options.find(({ value }) => value === to)?.value;
    case 'color':
      if (typeof to !== 'string') return undefined;
      if (widget.palette) return widget.palette.find((color) => color.toLowerCase() === to.toLowerCase());
      return /^#[0-9a-f]{6}$/iu.test(to) ? to.toLowerCase() : undefined;
    default:
      return undefined;
  }
}
