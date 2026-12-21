import type { CreatorCommand, QuestionSession } from '@ogm/contracts/browser';
import { commandSource, targetSource } from '../worker-builds/review-command';
import type { ReviewCard } from './model';

export type TaskScope = 'chat' | 'game' | 'all';
export type TaskContext = { gameId: string; ticket?: string; title?: string; jobId?: string };
export type TaskSection = { part?: string; section?: string };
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

function reviewSection(card: ReviewCard): string {
  if ('review' in card && card.review.kind !== 'standalone-preview') {
    const category = card.review.round.category;
    if (category === 'art') return 'Looks';
    if (category === 'gameplay') return 'Play';
    if (category === 'sound') return 'Sound';
  }
  return 'Other';
}

export function groupTasks(
  scope: TaskScope,
  context: TaskContext | undefined,
  cards: readonly ReviewCard[],
  decisions: readonly CreatorCommand[],
  sessions: readonly QuestionSession[],
  sections: ReadonlyMap<string, TaskSection>,
): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const group = (gameId: string, ticket: string | null | undefined, fallback = 'Other', jobId?: string | null) => {
    if (scope !== 'all' && (!context || context.gameId !== gameId)) return undefined;
    if (scope === 'chat' && !((ticket && ticket === context?.ticket) || (!ticket && jobId && jobId === context?.jobId)))
      return undefined;
    const data = ticket ? sections.get(`${gameId}:${ticket}`) : undefined;
    const title =
      scope === 'chat'
        ? context?.title || 'This chat'
        : scope === 'game'
          ? data?.part || 'Other'
          : data?.section || fallback;
    if (!groups.has(title)) groups.set(title, { title, cards: [], decisions: [], sessions: [] });
    return groups.get(title)!;
  };
  for (const card of cards) {
    const jobId = 'command' in card ? card.command.job_id : undefined;
    group(taskCardGame(card), taskCardTicket(card), reviewSection(card), jobId)?.cards.push(card);
  }
  for (const decision of decisions)
    group(decision.game_id, decision.ticket, 'Other', decision.job_id)?.decisions.push(decision);
  for (const session of sessions) if (scope !== 'chat') group(session.game_id, null)?.sessions.push(session);
  return [...groups.values()];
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
