import { useQueries } from '@tanstack/react-query';
import type { TaskItem } from '@ogm/contracts/browser';
import { unread } from '../../routes/admin/last-answer';
import type { Preview } from '../../routes/review/PreviewReviews';
import type { Round } from '../../routes/review/RoundReviews';
import type { WorkerReview } from './useWorkerReviews';
import { readList } from '../../lib/api/read-list';

// History supplies media only for a still-live Task; it never creates Tasks on its own.
export function useTaskReviewHistory(
  tasks: readonly TaskItem[],
  available: readonly WorkerReview[],
  creatorId?: string,
  waiting = false,
) {
  const missing =
    waiting || !creatorId
      ? []
      : tasks.flatMap((task) => {
          const { identity, command } = task;
          if (identity.source !== 'game' || !command.review_round_id) return [];
          if (
            available.some(
              (review) =>
                review.gameId === identity.game_id &&
                review.kind !== 'standalone-preview' &&
                review.round.id === command.review_round_id &&
                review.round.ticket === identity.ticket &&
                (review.kind === 'preview' ||
                  !review.round.buildId ||
                  review.round.track === 'prototype-publish' ||
                  review.round.buildId === `live-${review.round.id}`),
            )
          )
            return [];
          return [
            {
              gameId: identity.game_id,
              ticket: identity.ticket,
              roundId: command.review_round_id,
              commandId: identity.command_id,
            },
          ];
        });
  const scopes = [...new Map(missing.map((item) => [JSON.stringify([item.gameId, item.ticket]), item])).values()];
  const history = useQueries({
    queries: scopes.map(({ gameId, ticket }) => ({
      queryKey: ['task-review-history', gameId, ticket, creatorId],
      queryFn: () =>
        readList<{ rounds: Round[] }>(
          `/games/${encodeURIComponent(gameId)}/review-rounds?includeGameplay=1&historyTicket=${encodeURIComponent(ticket)}`,
        ),
      refetchInterval: 30_000,
      retry: false,
    })),
  });
  const found = missing.flatMap((item) => {
    const index = scopes.findIndex((scope) => scope.gameId === item.gameId && scope.ticket === item.ticket);
    const round = history[index]?.data?.rounds.find(
      (row) => row.id === item.roundId && row.ticket === item.ticket && !row.superseded,
    );
    return round ? [{ ...item, round }] : [];
  });
  const builds = found.filter(
    ({ round }) => round.buildId && round.track !== 'prototype-publish' && round.buildId !== `live-${round.id}`,
  );
  const previews = useQueries({
    queries: builds.map(({ gameId, ticket, commandId, round }) => ({
      queryKey: ['task-review-preview', gameId, ticket, round.buildId, commandId, creatorId],
      queryFn: () =>
        readList<{ preview: Preview }>(
          `/games/${encodeURIComponent(gameId)}/previews/${encodeURIComponent(ticket)}/${encodeURIComponent(round.buildId!)}/task?commandId=${encodeURIComponent(commandId)}`,
        ),
      refetchInterval: 30_000,
      retry: false,
    })),
  });
  const reviews: WorkerReview[] = [];
  for (const item of found) {
    const index = builds.indexOf(item);
    if (index < 0) reviews.push({ kind: 'round', gameId: item.gameId, round: item.round });
    else {
      const preview = previews[index]?.data?.preview;
      if (preview?.ticket === item.ticket && preview.buildId === item.round.buildId)
        reviews.push({ kind: 'preview', gameId: item.gameId, round: item.round, preview });
    }
  }
  return {
    reviews,
    loading: history.some((query) => query.isLoading) || previews.some((query) => query.isLoading),
    error: history.some(unread) || previews.some(unread),
  };
}
