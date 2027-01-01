import { isThingStep } from '@ogm/contracts/browser';

import type { ChangeEditor } from '../editor/chat-change/apply';
import type { GameConversationTurn } from './game-conversation-turns';

/**
 * The things "Which one?" offers: those of the kind they named, when their names tell them apart. Otherwise none, and
 * the tap on the canvas says which (#4482).
 */
export function whichOne(
  editor: ChangeEditor | undefined,
  turn: GameConversationTurn,
): { id: string; label: string }[] {
  const [step] = turn.change ?? [];
  const things = editor?.things?.();
  if (!step || !isThingStep(step) || !step.who || !('ask' in step.who) || !things) return [];
  const { kind } = step.who;
  const options = (kind === undefined ? [] : things.all(kind)).flatMap((id) => {
    const thing = things.thing(id);
    return thing ? [{ id, label: thing.label }] : [];
  });
  return new Set(options.map(({ label }) => label)).size === options.length ? options.slice(0, 12) : [];
}

/** The turn as if the tapped thing had been selected when the message was sent. */
export const chosen = (turn: GameConversationTurn, id: string): GameConversationTurn => ({
  ...turn,
  change: [{ ...turn.change![0]!, who: { marks: [1] }, ids: [id] }],
});
