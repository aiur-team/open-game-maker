import type { ControlDecl, DesignDoc } from '@ogm/contracts/browser';

import type { ControlContext } from '../Inspector';
import type { EditorSessionState } from '../session';

/** The kinds with an input. The others are placed or drawn on the canvas. */
const inputs = new Set(['slider', 'count', 'toggle', 'choice', 'color', 'text', 'asset']);
export const hasInput = ({ widget }: ControlDecl) => inputs.has(widget.kind);

/** A change that is still saving locks nothing, or a second drag could not start. One that could not be saved does. */
export const isLocked = ({ readOnly, saved, ephemeral }: EditorSessionState) =>
  readOnly || (saved === 'not-saved' && !ephemeral);

/** What the design holds for each of a control's targets, or its default where the design holds nothing. */
export function heldValues({ control, targets }: ControlContext, doc: DesignDoc): unknown[] {
  const holders = targets === 'global' ? [doc.globals] : targets.map((id) => doc.entities[id]?.props);
  return holders.map((values) => values?.[control.id] ?? control.default);
}

/** A count is a slider here, never a pair of buttons. */
export function countAsSlider(context: ControlContext): ControlContext {
  const { control } = context;
  if (control.widget.kind !== 'count') return context;
  const { min, max } = control.widget;
  return { ...context, control: { ...control, widget: { kind: 'slider', min, max } } };
}
