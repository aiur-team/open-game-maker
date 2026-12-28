import { isLocal, type HistoryEntry } from './session-history';

export type HistoryMode =
  | { kind: 'normal'; /** The play it was made in. */ play?: number }
  | { kind: 'undo'; entry: HistoryEntry }
  | { kind: 'redo'; entry: HistoryEntry };

/** A change as it was made, or `undo` with the change it took back. */
export type EditStep = { at: number; how: HistoryMode['kind']; entry: HistoryEntry };
/** The last changes, the newest last. */
export type EditSteps = {
  steps?: readonly EditStep[];
  /** Undo's line, the newest last. */
  line?: readonly HistoryEntry[];
  /** The play that runs, or the last one while its changes can be put back (`play/play-changes.ts`). */
  play?: { id: number; runs: boolean };
};

const MAX_STEPS = 20;

/** Undo's and Redo's lines, as the editor shows them. */
export const lines = (undo: readonly HistoryEntry[], redo: readonly HistoryEntry[]) => ({
  line: undo,
  canUndo: undo.length > 0,
  canRedo: redo.length > 0,
});

/** A change that is made again is in the play it was made in first. */
export function playOf(mode: HistoryMode): number | undefined {
  if (mode.kind === 'normal') return mode.play;
  return isLocal(mode.entry) ? undefined : mode.entry.play;
}

/** Both lines once this step is made, taken back or made again. */
export function moved(
  mode: HistoryMode,
  step: HistoryEntry,
  undo: readonly HistoryEntry[],
  redo: readonly HistoryEntry[],
): { undo: HistoryEntry[]; redo: HistoryEntry[] } {
  if (mode.kind === 'undo') return { undo: undo.filter((entry) => entry !== mode.entry), redo: [...redo, mode.entry] };
  return { undo: [...undo, step], redo: mode.kind === 'redo' ? redo.slice(0, -1) : [] };
}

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
