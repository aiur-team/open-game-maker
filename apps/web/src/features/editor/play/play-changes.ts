import type { StoreApi } from 'zustand/vanilla';

import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import type { EditorSessionState } from '../session';
import { isLocal } from '../session-history';
import { createIntent } from '../transactions';

type ValueCommand = Exclude<EditorCommand, { op: 'invoke' }>;
type Store = Pick<StoreApi<EditorSessionState>, 'getState' | 'setState'>;

let plays = 0;

/** Play begins: what is changed from now on belongs to it. What an earlier play changed is kept. */
export const markPlay = (store: Store) => store.setState({ play: { id: (plays += 1), runs: true } });

/** Back in the editor: later changes are not the play's, which can still be put back. */
export function endPlay(store: Store) {
  const { play } = store.getState();
  if (play?.runs) store.setState({ play: { ...play, runs: false } });
}

/** Leaves the play's changes. A play that still runs starts counting again. */
export function keepPlay(store: Store) {
  if (store.getState().play?.runs) markPlay(store);
  else store.setState({ play: undefined });
}

/** Everything from this play goes back in one step, which Undo can reverse. */
export async function discardPlay(store: Store) {
  await store.getState().edit?.((doc) => {
    const changes = playChanges(store.getState());
    if (!changes.length) return undefined;
    const baseValues = Object.assign({}, ...changes.map(({ key, base }) => ({ [key]: base }))) as Record<
      string,
      unknown
    >;
    return createIntent(
      doc,
      changes.map(({ command }) => command),
      'Put back',
      { baseValues },
    );
  });
}

type PlayChange = {
  /** `control@target`. */
  key: string;
  /** Brings back what was there before the play. */
  command: ValueCommand;
  /** What the design held then. */
  base: unknown;
};

/**
 * What the play changed and is still there, from the steps that Undo has: for each control and target the way back to
 * the value before the play. A step after the play on the same setting makes it the creator's own again.
 */
export function playChanges({
  line = [],
  play,
  doc,
}: Pick<EditorSessionState, 'line' | 'play' | 'doc'>): readonly PlayChange[] {
  if (!play) return [];
  const changes = new Map<string, PlayChange & { last: ValueCommand['op'] }>();
  for (const step of line) {
    if (isLocal(step)) continue;
    if (step.play !== play.id) {
      for (const { key } of single(step.commands)) changes.delete(key);
      continue;
    }
    const backs = new Map(single(step.inverseCommands ?? []).map((back) => [back.key, back.command]));
    for (const { key, command } of single(step.commands)) {
      const change = changes.get(key);
      const back = backs.get(key);
      if (change) change.last = command.op;
      else if (back)
        changes.set(key, {
          key,
          command: back,
          base: step.beforeDoc && valueIn(step.beforeDoc, back),
          last: command.op,
        });
    }
  }
  return [...changes.values()].filter(({ command, last }) =>
    command.op === 'set' ? canonical(valueIn(doc, command)) !== canonical(command.value) : last === 'set',
  );
}

/** One command for each target. */
const single = (commands: readonly EditorCommand[]) =>
  commands.flatMap((command) => {
    if (command.op === 'invoke') return [];
    const { control, targets } = command;
    return (targets === 'global' ? (['global'] as const) : targets).map((target) => ({
      key: `${control}@${target}`,
      command: { ...command, targets: target === 'global' ? ('global' as const) : [target] } as ValueCommand,
    }));
  });

const valueIn = ({ globals, entities }: DesignDoc, { control, targets }: ValueCommand) =>
  targets === 'global' ? globals[control] : entities[targets[0]!]?.props[control];
