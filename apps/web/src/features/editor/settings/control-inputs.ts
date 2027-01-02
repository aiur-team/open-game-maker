import type { ControlDecl, DesignDoc, Patch } from '@ogm/contracts/browser';
import { apply, canonical } from '@ogm/design-log/browser';

import type { ControlContext } from '../control-context';
import type { EditorSessionState } from '../session';

/** The kinds with an input. The others are placed or drawn on the canvas. */
const inputs = new Set(['slider', 'count', 'toggle', 'choice', 'color', 'text', 'asset', 'curve', 'table']);
export const hasInput = ({ widget }: ControlDecl) => inputs.has(widget.kind);

/** Its input stands under its name or fills the list, and is too high to share a low panel with the chips. */
export const isWide = ({ widget }: ControlDecl) => ['curve', 'table', 'lines'].includes(widget.kind);

const isList = (value: unknown) => typeof value === 'object' && value !== null;
/* A property that is taken away is `undefined` until it is saved, which is no JSON. */
const written = (value: unknown) => canonical(JSON.parse(JSON.stringify(value)));
/** Whether two values are the same. A list is a new one at every step. */
export const isSame = (one: unknown, other: unknown) =>
  Object.is(one, other) || (isList(one) && isList(other) && written(one) === written(other));

/** A change that is still saving locks nothing, or a second drag could not start. One that could not be saved does. */
export const isLocked = ({ readOnly, saved, ephemeral }: EditorSessionState) =>
  readOnly || (saved === 'not-saved' && !ephemeral);

/** Where the design keeps the values of a control: one place for each of its targets. */
const holders = ({ targets }: Pick<ControlContext, 'targets'>, doc: DesignDoc) =>
  targets === 'global'
    ? [{ path: ['globals'], values: doc.globals }]
    : targets.map((id) => ({ path: ['entities', id, 'props'], values: doc.entities[id]?.props ?? {} }));

/** What the design holds for each of a control's targets, or its default where the design holds nothing. */
export function heldValues(context: ControlContext, doc: DesignDoc): unknown[] {
  const { control } = context;
  return holders(context, doc).map(({ values }) => values[control.id] ?? control.default);
}

/**
 * The design with these values, by control, and the change that brings the running game to it. The game may have another
 * value than the design holds, so the change names every target, also one where the design has this value already.
 */
export function withValues(
  context: Pick<ControlContext, 'targets'>,
  doc: DesignDoc,
  changes: Readonly<Record<string, unknown>>,
) {
  const patches = Object.entries(changes).flatMap(([id, value]) =>
    holders(context, doc).map(({ path, values }): Patch => ({
      op: id in values ? 'replace' : 'add',
      path: [...path, id],
      value,
    })),
  );
  return { doc: apply(doc, patches), patches };
}

/** A count is a slider here, never a pair of buttons. */
export function countAsSlider(context: ControlContext): ControlContext {
  const { control } = context;
  if (control.widget.kind !== 'count') return context;
  const { min, max } = control.widget;
  return { ...context, control: { ...control, widget: { kind: 'slider', min, max } } };
}
