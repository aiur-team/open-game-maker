import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { commandSource, targetSource } from '../worker-builds/review-command';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { ReviewCard } from './model';
import type { Ticket } from './useTaskImages';

export type TaskScope = 'chat' | 'game' | 'all';
export type TaskContext = { gameId: string; ticket?: string; title?: string; jobId?: string };
export type TaskGroup = {
  title: string;
  cards: ReviewCard[];
  decisions: CreatorCommand[];
  sessions: QuestionSession[];
};

export function taskCardGame(card: ReviewCard): string {
  return 'review' in card
    ? card.review.gameId
    : 'command' in card
      ? commandSource(card.command)
      : targetSource(card.target);
}

export function taskCardTicket(card: ReviewCard): string | null | undefined {
  return 'review' in card
    ? card.review.kind === 'standalone-preview'
      ? card.review.preview.ticket
      : card.review.round.ticket
    : 'command' in card
      ? card.command.ticket
      : card.target.ticket;
}

export function taskCardContext(card: ReviewCard, current?: TaskContext): TaskContext | undefined {
  const gameId = taskCardGame(card);
  if (gameId === 'core' || gameId === 'core:pc') return undefined;
  const ticket = taskCardTicket(card);
  const jobId = 'command' in card ? card.command.job_id : undefined;
  if (
    current?.gameId === gameId &&
    ((ticket && current.ticket === ticket) || (!ticket && jobId && current.jobId === jobId))
  )
    return current;
  return { gameId, ...(ticket ? { ticket } : {}), ...(jobId ? { jobId } : {}), title: card.title };
}

/** Requests use the containing conversation/game as their scope and group by game in the library. */
export function groupRequests(
  scope: TaskScope,
  context: TaskContext | undefined,
  cards: readonly ReviewCard[],
  decisions: readonly CreatorCommand[],
  sessions: readonly QuestionSession[],
  gameTitles: ReadonlyMap<string, string | undefined>,
): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const get = (gameId: string, ticket?: string | null, jobId?: string | null) => {
    if (scope !== 'all' && context?.gameId !== gameId) return undefined;
    if (scope === 'chat' && !((ticket && ticket === context?.ticket) || (!ticket && jobId && jobId === context?.jobId)))
      return undefined;
    const key = scope === 'all' ? gameId : 'requests';
    if (!groups.has(key))
      groups.set(key, {
        title:
          scope === 'all'
            ? gameTitles.get(gameId) || (gameId.startsWith('core') ? 'Open Game Maker' : gameId)
            : 'Requests',
        cards: [],
        decisions: [],
        sessions: [],
      });
    return groups.get(key)!;
  };
  for (const card of cards)
    get(taskCardGame(card), taskCardTicket(card), 'command' in card ? card.command.job_id : undefined)?.cards.push(
      card,
    );
  for (const decision of decisions) get(decision.game_id, decision.ticket, decision.job_id)?.decisions.push(decision);
  for (const session of sessions) if (scope !== 'chat') get(session.game_id)?.sessions.push(session);
  if (scope !== 'all') return [...groups.values()];
  // Keep the library's game order even when the current feed mixes rounds and Commands.
  const ordered = [...gameTitles.keys(), ...groups.keys()];
  return [...new Set(ordered)].flatMap((id) => (groups.has(id) ? [groups.get(id)!] : []));
}

/** What a list of requests holds, to notice when a row came or went. */
export const requestsKey = (groups: readonly TaskGroup[]) =>
  groups
    .map(
      (group) =>
        `${group.title}:${group.cards.map((card) => card.key).join(',')}:${group.decisions.map((item) => item.decision_id).join(',')}`,
    )
    .join('|');

/** The tasks whose own pictures a list shows. Finished ones ask for theirs once their list is open. */
export function picturedTickets(
  groups: readonly TaskGroup[],
  workers: readonly WorkerBuild[],
  scope: TaskScope,
  context: TaskContext | undefined,
  everyTask: boolean,
): Ticket[] {
  return [
    ...groups.flatMap(({ cards }) =>
      cards.flatMap((card) => {
        const gameId = taskCardGame(card);
        const ticket = taskCardTicket(card);
        return ticket && !gameId.startsWith('core') ? [{ gameId, ticket }] : [];
      }),
    ),
    ...groups.flatMap(({ decisions }) =>
      decisions.flatMap((item) => (item.ticket ? [{ gameId: item.game_id, ticket: item.ticket }] : [])),
    ),
    ...workers.flatMap(({ ticket: key, percent, listed }) => {
      // Each picture is a read of its own. A list of all open work shows the game's cover instead.
      if (listed) return [];
      const gameId = key.slice(0, key.lastIndexOf(':'));
      const ticket = key.slice(key.lastIndexOf(':') + 1);
      const included = everyTask || (gameId === context?.gameId && (scope === 'game' || ticket === context.ticket));
      return included && percent !== 100 && ticket && !gameId.startsWith('core') ? [{ gameId, ticket }] : [];
    }),
    ...(scope === 'chat' && context?.ticket ? [{ gameId: context.gameId, ticket: context.ticket }] : []),
  ];
}
