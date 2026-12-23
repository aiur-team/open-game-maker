import { api } from '../../lib/api/client';
import type { Round } from '../../routes/review/RoundReviews';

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
    api<{ rounds: Round[] }>(
      `/games/${encodeURIComponent(gameId!)}/review-rounds?includeGameplay=1&activity=1&activityOffset=${page * 20}`,
    ),
  retry: false as const,
});
