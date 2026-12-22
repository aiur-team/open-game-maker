import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import type { EditorIntent } from './transactions';

/** A change to something kept outside the saved design, such as the arena's layout. Undo and Redo apply one side of it. */
export type LocalChange<State = unknown> = {
  before: State;
  after: State;
  /** False where it cannot change now; the step then stays in line. */
  apply(state: State): boolean;
};

export type HistoryEntry = EditorIntent | LocalChange;

export const isLocal = (entry: HistoryEntry): entry is LocalChange => 'apply' in entry;

/**
 * Undo's and Redo's lines, newest last, once what the local changes were made to went back to `state` by itself. The
 * local changes up to that state can be undone, also one that Undo had just taken back; the later ones are gone. Changes
 * to the design keep their places.
 */
export function rewound(state: unknown, undo: readonly HistoryEntry[], redo: readonly HistoryEntry[]) {
  const changes = [...undo, ...[...redo].reverse()].filter(isLocal);
  const standing = changes.slice(0, changes.findIndex(({ after }) => after === state) + 1);
  return {
    undo: [
      ...undo.filter((entry) => !isLocal(entry) || standing.includes(entry)),
      ...standing.filter((entry) => redo.includes(entry)),
    ],
    redo: redo.filter((entry) => !isLocal(entry)),
  };
}

export function inverseIntent(intent: EditorIntent, doc: DesignDoc): EditorIntent {
  return {
    label: `Undo ${intent.label}`,
    commands: intent.inverseCommands ?? [],
    inverseCommands: intent.commands,
    strictBefore: intent.strictBefore ? doc : undefined,
    strictBuildId: intent.strictBuildId,
    patches: intent.inverse,
    inverse: intent.patches,
    doc: apply(doc, intent.inverse),
  };
}

/** A preview's first design with the entities these commands created, so that reverting the others keeps them. */
export function withCreated(baseline: DesignDoc, commands: readonly EditorCommand[]): DesignDoc {
  const entities = { ...baseline.entities };
  let changed = false;
  for (const command of commands) {
    if (
      command.op !== 'invoke' ||
      command.command !== 'entity.create' ||
      !command.args ||
      typeof command.args !== 'object'
    )
      continue;
    const args = command.args as Record<string, unknown>;
    if (
      typeof args.entityId !== 'string' ||
      typeof args.prefab !== 'string' ||
      typeof args.parent !== 'string' ||
      !args.props ||
      typeof args.props !== 'object' ||
      Array.isArray(args.props) ||
      entities[args.entityId]
    )
      continue;
    entities[args.entityId] = {
      id: args.entityId,
      prefab: args.prefab,
      level: args.parent,
      origin: 'creator',
      props: structuredClone(args.props as Record<string, unknown>),
    };
    changed = true;
  }
  return changed ? { ...baseline, entities } : baseline;
}
