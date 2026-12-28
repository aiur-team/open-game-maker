import {
  isChatSetting,
  nextValue,
  type ChangedValue,
  type ControlDecl,
  type DesignDoc,
  type OfferedStep,
  type Settable,
} from '@ogm/contracts/browser';
import { linkedChanges } from '@ogm/design-log/browser';

import { controlContext } from '../control-context';

/** A turn's change: what the chat offered, and what this or another page made of it. */
export type TurnChange = { change: readonly OfferedStep[]; changed?: readonly ChangedValue[] | null };

/** One setting in the line under a reply. `from` is left out where only the new value matters. */
export type LinePart = { label: string; from?: string; to: string; colour?: string; tied?: true };
export type ChangeLine =
  /** The game has it. `undo` while no later change stands in its way. */
  | { is: 'changed' | 'later'; parts: LinePart[] }
  | { is: 'undone' }
  /** Nothing to change: the setting was at its end. */
  | { is: 'end'; parts: LinePart[] }
  /** Nothing has changed. A press makes it so. */
  | { is: 'waiting'; parts: LinePart[] }
  /** No setting can do it. */
  | { is: 'unfit' };

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
const find = (controls: readonly ControlDecl[], id: string) =>
  controls.find((control) => control.id === id && isChatSetting(control));
const valueOf = (control: ControlDecl, doc: DesignDoc) => controlContext(control, doc, undefined)?.value;

/** The values the design has now, for the settings of a change. */
export const valuesNow = (controls: readonly ControlDecl[], doc: DesignDoc, ids: readonly { control: string }[]) =>
  ids.map((step) => {
    const control = find(controls, step.control);
    return control && valueOf(control, doc);
  });

/** These values with every setting that the game declares to move along with them. */
export const movedAlong = (controls: readonly ControlDecl[], doc: DesignDoc, values: readonly ChangedValue[]) =>
  linkedChanges(controls, (id) => doc.globals[id], Object.fromEntries(values.map(({ control, to }) => [control, to])));

/** What the change would do to this design. Nothing when a setting is gone or no longer takes the step. */
export function planChange(
  change: readonly OfferedStep[],
  controls: readonly ControlDecl[],
  doc: DesignDoc,
): ChangedValue[] | undefined {
  const plan = change.flatMap((step) => {
    const control = find(controls, step.control);
    const from = control && (valueOf(control, doc) as Settable | undefined);
    const to = control && nextValue(control.widget, from, step);
    return from === undefined || to === undefined ? [] : [{ control: step.control, from, to }];
  });
  if (plan.length !== change.length || !plan.length) return undefined;
  const linked = movedAlong(controls, doc, plan);
  const isAsked = (id: string) => plan.some(({ control }) => control === id);
  return [
    // A setting stops where the last one it pushes has no room left.
    ...plan.map((value) => ({ ...value, to: linked[value.control] as Settable })),
    ...Object.entries(linked).flatMap(([id, to]): ChangedValue[] => {
      const control = isAsked(id) ? undefined : find(controls, id);
      return control ? [{ control: id, from: valueOf(control, doc) as Settable, to: to as Settable, tied: true }] : [];
    }),
  ];
}

/** Whether nobody has moved these settings since the message was sent. */
export const isUnmoved = (change: readonly OfferedStep[], controls: readonly ControlDecl[], doc: DesignDoc) =>
  valuesNow(controls, doc, change).every((value, index) => same(value, change[index]!.from));

const ASKS_THE_CHAT = /^(?:please,? |hey,? |ok,? |so,? )?(?:can|could|would|will) (?:you|we)\b/iu;
const TO_TELL = /^\W*(?:please )?(?:tell|say|explain|describe|show|know|think|remember|see|list|check)\b/iu;
const ASKING = /^(?:what|how|why|which|who|is|are|does|did|was|were|am)\b(?! about\b)/iu;

/**
 * Whether the words ask something. The model is told that a question changes nothing; where it thinks otherwise, the
 * person decides with a press. "Can you make it faster?" asks for a change, "Can you tell me how fast it is?" does not.
 */
export function onlyAsks(message: string): boolean {
  const sentences = message.split(/(?<=[.!?？])\s+|\n+/u).map((sentence) => sentence.trim());
  return sentences.some((sentence) => {
    // What the message replies to.
    if (sentence.startsWith('>')) return false;
    const asked = ASKS_THE_CHAT.exec(sentence);
    if (asked) return TO_TELL.test(sentence.slice(asked[0].length));
    return ASKING.test(sentence) || /[?？][\s!?？"')\]]*$/u.test(sentence);
  });
}

function said(control: ControlDecl | undefined, value: Settable): string {
  const { widget } = control ?? {};
  if (widget?.kind === 'choice') return widget.options.find((option) => option.value === value)?.label ?? String(value);
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  return String(value);
}

function partsOf(
  values: readonly ChangedValue[],
  change: readonly OfferedStep[],
  controls: readonly ControlDecl[],
): LinePart[] {
  return values.map(({ control: id, from, to, tied }) => {
    const control = find(controls, id);
    const label = control?.label ?? change.find((step) => step.control === id)?.label ?? id;
    if (typeof to !== 'number') return { label, to: said(control, to), colour: isColour(control, to), tied };
    const unit = control?.widget.kind === 'slider' && control.widget.unit ? ` ${control.widget.unit}` : '';
    return { label, from: said(control, from), to: `${said(control, to)}${unit}`, tied };
  });
}
const isColour = (control: ControlDecl | undefined, value: Settable) =>
  control?.widget.kind === 'color' ? String(value) : undefined;

/** What the line under a reply says now. Without the open editor it can only repeat what was reported. */
export function changeLine(
  { change, changed }: TurnChange,
  editor?: { controls: readonly ControlDecl[]; doc: DesignDoc },
): ChangeLine {
  const { controls = [], doc } = editor ?? {};
  if (!change.length) return { is: 'unfit' };
  if (!changed) {
    const plan = doc && planChange(change, controls, doc);
    if (!plan) return doc ? { is: 'unfit' } : { is: 'waiting', parts: [] };
    return { is: 'waiting', parts: partsOf(plan, change, controls) };
  }
  const moved = changed.filter(({ from, to }) => !same(from, to));
  if (!moved.length) return { is: 'end', parts: partsOf(changed, change, controls) };
  const parts = partsOf(moved, change, controls);
  if (!doc) return { is: 'later', parts };
  const now = valuesNow(controls, doc, moved);
  if (now.every((value, index) => same(value, moved[index]!.to))) return { is: 'changed', parts };
  if (now.every((value, index) => same(value, moved[index]!.from))) return { is: 'undone' };
  return { is: 'later', parts };
}

/** A label before a number: "Fall time at level 1: 40", as "level 1 40" would read as one number. */
export const beforeNumber = (label: string) => (/\d$/u.test(label) ? `${label}:` : label);

/** The line in words, for a voice. */
export function spokenLine(line: ChangeLine): string {
  if (line.is === 'unfit' || line.is === 'waiting') return 'Not changed yet.';
  if (line.is === 'undone') return 'Undone.';
  const each = line.parts.map(({ label, from, to, colour, tied }) => {
    let words = `${label}: ${to}`;
    if (line.is === 'end') words = `${label} is already ${to}`;
    else if (colour) words = `${label} changed`;
    else if (from) words = `${beforeNumber(label)} ${from} to ${to}`;
    return tied ? `and with it ${words}` : words;
  });
  return `${each.join(', ')}.`;
}
