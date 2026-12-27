import type { HistoryEntry } from './session-history';

export type HistoryMode =
  { kind: 'normal' } | { kind: 'undo'; entry: HistoryEntry } | { kind: 'redo'; entry: HistoryEntry };

/** A change as it was made, or `undo` with the change it took back. */
export type EditStep = { at: number; how: HistoryMode['kind']; entry: HistoryEntry };
/** The last changes, the newest last. */
export type EditSteps = { steps?: readonly EditStep[] };

const MAX_STEPS = 20;

/** Undo's and Redo's lines, as the editor shows them. */
export const lines = (undo: readonly HistoryEntry[], redo: readonly HistoryEntry[]) => ({
  canUndo: undo.length > 0,
  canRedo: redo.length > 0,
});

export const withStep = ({ steps = [] }: EditSteps, mode: HistoryMode, made: HistoryEntry): EditSteps => ({
  steps: [...steps, { at: Date.now(), how: mode.kind, entry: mode.kind === 'undo' ? mode.entry : made }].slice(
    -MAX_STEPS,
  ),
});

/** The lines, and the steps without those in neither line any more: the game or the server refused them. */
export const withoutLost = ({ steps }: EditSteps, undo: readonly HistoryEntry[], redo: readonly HistoryEntry[]) => ({
  ...lines(undo, redo),
  steps: steps?.filter(({ entry }) => undo.includes(entry) || redo.includes(entry)),
});
