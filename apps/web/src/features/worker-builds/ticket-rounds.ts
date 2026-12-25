import type { CommandReviewEntry } from '@ogm/contracts/browser';
import { api } from '../../lib/api/client';
import type { Round } from '../../routes/review/RoundReviews';
import { readList } from '../../lib/api/read-list';

/** Whether a round was asked by this Command: a saved answer names only its Command. */
export const roundAsks = ({ commandIds, decisionIds }: Pick<Round, 'commandIds' | 'decisionIds'>, command: string) =>
  [commandIds, decisionIds].some((ids) => ids?.includes(command));

/**
 * Whether a saved answer is the round's own, so that both show once. It falls between the round and its verdict; another
 * one reused the decision's id.
 */
export const answersRound = (round: Round, { decision_id, at }: Pick<CommandReviewEntry, 'decision_id' | 'at'>) =>
  roundAsks(round, decision_id) &&
  (!round.verdict ||
    round.verdict === 'dismissed' ||
    (Date.parse(at) >= Date.parse(round.postedAt ?? '') && Date.parse(at) <= Date.parse(round.verdictAt ?? '')));

/** Every review round of one task, answered or open, with the previews its notes changed. */
export const ticketRounds = (
  gameId: string | undefined,
  ticket: string | undefined,
  creatorId: string | undefined,
) => ({
  queryKey: ['ticket-review-history', creatorId, gameId, ticket],
  enabled: Boolean(creatorId && gameId && ticket),
  queryFn: () =>
    api<{ rounds: Round[]; previewChanges?: { id: string; postedAt: string; sha: string }[] }>(
      `/games/${encodeURIComponent(gameId!)}/review-rounds?includeGameplay=1&historyTicket=${encodeURIComponent(ticket!)}`,
    ),
  refetchInterval: 30_000,
  retry: false as const,
});

/** One page of a game's newest review rounds, answered or open. */
export const gameRounds = (gameId: string | undefined, creatorId: string | undefined, page = 0) => ({
  queryKey: ['activity-artifacts', creatorId, gameId, page],
  enabled: Boolean(creatorId && gameId),
  queryFn: () =>
    readList<{ rounds: Round[] }>(
      `/games/${encodeURIComponent(gameId!)}/review-rounds?includeGameplay=1&activity=1&activityOffset=${page * 20}`,
    ),
  retry: false as const,
});
