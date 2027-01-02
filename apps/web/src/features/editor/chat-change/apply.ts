import {
  isMixed,
  type ChangedValue,
  type ControlDecl,
  type DesignDoc,
  type EditorCommand,
  type OfferedStep,
} from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand/vanilla';

import type { EditorSessionState } from '../session';
import { isLocal } from '../session-history';
import type { EditStep } from '../session-steps';
import { createIntent, type EditorIntent } from '../transactions';
import type { ThingsTools } from './apply-things';
import { askedFor, findSetting, isUnmoved, movedAlong, planChange, valuesNow } from './decide';

/** Where the line of steps stands: its last step, and what it holds of the line, the newest last. */
export type StepMark = { id: unknown; line: readonly unknown[] };
export type ChangeHistory = {
  mark(): StepMark;
  /** The mark once every step made until now is in the line, and before any made from now on. */
  settled(): Promise<StepMark | undefined>;
  /** Takes back the step with this mark, if it is still the last one then. Says whether it did. */
  undo(id: unknown): Promise<boolean>;
  subscribe(listener: () => void): () => void;
};

/** The open editor, as the chat uses it: the person's own session, with their checks, their lease and their Undo. */
export type ChangeEditor = {
  controls: readonly ControlDecl[];
  sessionStore: StoreApi<EditorSessionState>;
  /** The game's word for when a setting that waits shows, such as "Next floor". */
  next?: string;
  /** The placed things of the open canvas, as they are now (#4482). */
  things?: () => ThingsTools;
  /** The line of steps the top bar's Undo takes back on the open canvas, and that Undo. */
  history?: ChangeHistory;
};

const set = ({ control, to }: { control: string; to: unknown }): EditorCommand => ({
  ...{ op: 'set', control, targets: 'global', value: to },
});
/** With what moves along: also a list that a count makes longer, which no line shows. */
const setAll = (
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  values: readonly ChangedValue[],
  before?: DesignDoc,
) => Object.entries(movedAlong(controls, doc, values, before)).map(([control, to]) => set({ control, to }));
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
    // All colours together, also one that stays: "all green, and the chief red" would take his red away with the rest.
    const moved = plan?.filter(({ from, to }) => from !== to) ?? [];
    const isColour = ({ control }: ChangedValue) => Boolean(findSetting(controls, control)!.look);
    const isWritten = (value: ChangedValue) => moved.includes(value) || (isColour(value) && moved.some(isColour));
    const asked = plan?.filter(isWritten).map((value) => ({ ...value, to: askedFor(change, value.control, value.to) }));
    const commands = asked?.length ? setAll(controls, doc, asked) : [];
    return commands.length ? createIntent(doc, commands, `Changed ${labels(editor, plan!)}`) : undefined;
  };
  await sessionStore.getState().edit?.(make);
  return plan && !sessionStore.getState().readOnly && holds(editor, plan, 'to') ? plan : undefined;
}

const labels = ({ controls }: ChangeEditor, values: readonly { control: string }[]) =>
  values.map(({ control }) => findSetting(controls, control)?.label ?? control).join(', ');

/** The step in the editor's history that made these values out of the ones before. None after a reload. */
function stepOf({ controls, sessionStore }: ChangeEditor, values: readonly ChangedValue[]) {
  const moved = values.filter(({ from, to }) => from !== to);
  const has = (doc: DesignDoc, end: 'from' | 'to') =>
    valuesNow(controls, doc, moved).every((value, index) => value === moved[index]![end]);
  return [...(sessionStore.getState().steps ?? [])]
    .reverse()
    .find(
      (step): step is EditStep & { entry: EditorIntent & { beforeDoc: DesignDoc } } =>
        step.how !== 'undo' &&
        !isLocal(step.entry) &&
        step.entry.beforeDoc !== undefined &&
        has(step.entry.beforeDoc, 'from') &&
        has(step.entry.doc, 'to'),
    );
}

/** The values the other way round. */
const reversed = (values: readonly ChangedValue[]) =>
  values.filter(({ from, to }) => from !== to).map(({ control, from, to }) => ({ control, from: to, to: from }));

/**
 * Whether Undo would give back just what was there. After a reload nobody knows any more which of the enemies had which
 * colour, or what a shorter list had lost. And a setting moved since can stand in the way of one that is tied to it.
 */
export function canUndo(editor: ChangeEditor, values: readonly ChangedValue[]): boolean {
  const { controls, sessionStore } = editor;
  if (values.some(({ control }) => !findSetting(controls, control))) return false;
  const step = stepOf(editor, values);
  if (!step && values.some(({ from }) => isMixed(from))) return false;
  const moved = values.filter(({ from, to }) => from !== to);
  const own = moved.map(({ control }) => findSetting(controls, control)!.control.id);
  const written = step?.entry.commands.map((command) => (command.op === 'invoke' ? '' : command.control)) ?? [];
  const touched = movedAlong(controls, sessionStore.getState().doc, reversed(values));
  return Object.keys(touched).every((id) => own.includes(id) || written.includes(id));
}

/**
 * Takes the change back while its values stand. As the last step it is the editor's own Undo. Under later steps it is a
 * new step, which the top bar can undo in its turn: the later ones stay as they are.
 */
export async function undoChange(editor: ChangeEditor, values: readonly ChangedValue[]): Promise<void> {
  const { controls, sessionStore } = editor;
  const { steps = [], saved, canUndo: hasLast, undo, edit } = sessionStore.getState();
  const step = stepOf(editor, values);
  /* A later change that is still being saved is no step yet, and must not be the one that goes. */
  if (step && step === steps.at(-1) && hasLast && saved !== 'saving') return undo();
  await edit?.((doc) => {
    const moved = values.filter(({ from, to }) => from !== to);
    if (!holds(editor, moved, 'to') || !canUndo(editor, values)) return undefined;
    const back = backCommands(controls, doc, values, step?.entry);
    const baseValues = Object.fromEntries(
      back.flatMap((command) =>
        command.op === 'reset' ? [[`${command.control}@global`, step?.entry.beforeDoc.globals[command.control]]] : [],
      ),
    );
    return createIntent(doc, back, `Undo ${labels(editor, values)}`, { baseValues });
  });
}

function backCommands(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  values: readonly ChangedValue[],
  made?: EditorIntent & { beforeDoc: DesignDoc },
): EditorCommand[] {
  const isSince = (command: EditorCommand) =>
    command.op !== 'invoke' &&
    JSON.stringify(doc.globals[command.control]) !== JSON.stringify(made?.doc.globals[command.control]);
  /* The server's own way back gives the game's value again, not a copy of it. The colours of all figures are one
     setting, so where another figure has a new colour since, only these go back. */
  if (made?.inverseCommands && !made.commands.some(isSince)) return made.inverseCommands;
  return setAll(controls, doc, reversed(values), made?.beforeDoc);
}
