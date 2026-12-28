import type { ChangedValue, ControlDecl, DesignDoc, EditorCommand, OfferedStep } from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand/vanilla';

import type { EditorSessionState } from '../session';
import { isLocal } from '../session-history';
import type { EditStep } from '../session-steps';
import { createIntent, type EditorIntent } from '../transactions';
import { isUnmoved, movedAlong, planChange, valuesNow } from './decide';

/** The open editor, as the chat uses it: the person's own session, with their checks, their lease and their Undo. */
export type ChangeEditor = { controls: readonly ControlDecl[]; sessionStore: StoreApi<EditorSessionState> };

const set = ({ control, to }: { control: string; to: unknown }): EditorCommand => ({
  ...{ op: 'set', control, targets: 'global', value: to },
});
/** With what moves along: also a list that a count makes longer, which no line shows. */
const setAll = (controls: readonly ControlDecl[], doc: DesignDoc, values: readonly ChangedValue[]) =>
  Object.entries(movedAlong(controls, doc, values)).map(([control, to]) => set({ control, to }));
const holds = ({ controls, sessionStore }: ChangeEditor, values: readonly ChangedValue[], end: 'from' | 'to') => {
  const now = valuesNow(controls, sessionStore.getState().doc, values);
  return values.every((value, index) => now[index] === value[end]);
};

/**
 * Makes the change as one step, and answers with what it did, read back from the design. Nothing when it did not happen.
 * By itself (not `pressed`) it changes only what nobody has moved since the message was sent: the person's hand wins.
 */
export async function applyChange(
  editor: ChangeEditor,
  change: readonly OfferedStep[],
  pressed = false,
): Promise<ChangedValue[] | undefined> {
  const { controls, sessionStore } = editor;
  let plan: ChangedValue[] | undefined;
  const make = (doc: DesignDoc): EditorIntent | undefined => {
    if (!pressed && !isUnmoved(change, controls, doc)) return undefined;
    plan = planChange(change, controls, doc);
    const moved = plan?.filter(({ from, to }) => from !== to) ?? [];
    const commands = moved.length ? setAll(controls, doc, moved) : [];
    return commands.length ? createIntent(doc, commands, `Changed ${labels(editor, plan!)}`) : undefined;
  };
  await sessionStore.getState().edit?.(make);
  return plan && !sessionStore.getState().readOnly && holds(editor, plan, 'to') ? plan : undefined;
}

const labels = ({ controls }: ChangeEditor, values: readonly { control: string }[]) =>
  values.map(({ control }) => controls.find(({ id }) => id === control)?.label ?? control).join(', ');

/** The step in the editor's history that made these values out of the ones before. None after a reload. */
function stepOf(controls: readonly ControlDecl[], steps: readonly EditStep[], values: readonly ChangedValue[]) {
  const moved = values.filter(({ from, to }) => from !== to);
  return [...steps]
    .reverse()
    .find(
      ({ how, entry }) =>
        how !== 'undo' &&
        !isLocal(entry) &&
        entry.beforeDoc !== undefined &&
        valuesNow(controls, entry.beforeDoc, moved).every((value, index) => value === moved[index]!.from) &&
        moved.every(({ control, to }) =>
          entry.commands.some((command) => command.op === 'set' && command.control === control && command.value === to),
        ),
    );
}

/**
 * Takes the change back while its values stand. As the last step it is the editor's own Undo. Under later steps it is a
 * new step, which the top bar can undo in its turn: the later ones stay as they are.
 */
export async function undoChange(editor: ChangeEditor, values: readonly ChangedValue[]): Promise<void> {
  const { controls, sessionStore } = editor;
  const { steps = [], saved, canUndo, undo, edit } = sessionStore.getState();
  const step = stepOf(controls, steps, values);
  /* A later change that is still being saved is no step yet, and must not be the one that goes. */
  if (step && step === steps.at(-1) && canUndo && saved !== 'saving') return undo();
  await edit?.((doc) => {
    if (!holds(editor, values, 'to')) return undefined;
    const { inverseCommands, beforeDoc } = step && !isLocal(step.entry) ? step.entry : {};
    const moved = values.filter(({ from, to }) => from !== to);
    /* Back to the game's own value where it had that one, not to a copy of it. */
    const back =
      inverseCommands ??
      setAll(
        controls,
        doc,
        moved.map(({ control, from, to }) => ({ control, from: to, to: from })),
      );
    const baseValues = Object.fromEntries(
      back.flatMap((command) =>
        command.op === 'reset' ? [[`${command.control}@global`, beforeDoc?.globals[command.control]]] : [],
      ),
    );
    return createIntent(doc, back, `Undo ${labels(editor, values)}`, { baseValues });
  });
}
