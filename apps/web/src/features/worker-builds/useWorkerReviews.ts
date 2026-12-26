import { useQueries } from '@tanstack/react-query';
import { unread } from '../../routes/admin/last-answer';
import type { Preview } from '../../routes/review/PreviewReviews';
import type { Round } from '../../routes/review/RoundReviews';
import type { CreatorCommand, TaskItem } from '@ogm/contracts/browser';
import { useTaskReviewHistory } from './useTaskReviewHistory';
import { readList } from '../../lib/api/read-list';

export type WorkerReview = (
  | { kind: 'round'; gameId: string; gameTitle?: string; round: Round }
  | { kind: 'preview'; gameId: string; gameTitle?: string; preview: Preview; round: Round }
  | { kind: 'standalone-preview'; gameId: string; gameTitle?: string; preview: Preview }
) & { taskCommand?: CreatorCommand };

export const linkedReviewProps = (review: WorkerReview, creatorId?: string) => ({
  creatorId,
  taskCommand: review.taskCommand,
});

export const reviewTaskSuffix = (review: WorkerReview) =>
  review.taskCommand ? `:task:${review.taskCommand.decision_id}` : '';

type Game = { id: string; title?: string; slug?: string | null; ownerId?: string };

// Gameplay rounds are represented by their playable preview; the rounds endpoint excludes them.
export function useWorkerReviews(games: readonly Game[], creatorId?: string, tasks: readonly TaskItem[] = []) {
  const queries = useQueries({
    queries: games.flatMap((game) => [
      {
        queryKey: ['game-review-rounds', game.id, creatorId],
        enabled: Boolean(creatorId),
        queryFn: () =>
          readList<{ rounds: Round[] }>(`/games/${encodeURIComponent(game.id)}/review-rounds?includeGameplay=1`),
        refetchInterval: 30_000,
        retry: false,
      },
      {
        queryKey: ['game-previews', game.id, creatorId],
        enabled: Boolean(creatorId),
        queryFn: () => readList<{ previews: Preview[] }>(`/games/${encodeURIComponent(game.id)}/previews`),
        refetchInterval: 30_000,
        retry: false,
      },
    ]),
  });
  const reviews = !creatorId
    ? []
    : games.flatMap((game, index): WorkerReview[] => {
        const rounds = queries[index * 2]?.data as { rounds: Round[] } | undefined;
        const previews = queries[index * 2 + 1]?.data as { previews: Preview[] } | undefined;
        return [
          ...(rounds?.rounds ?? [])
            .filter(
              (round) => !round.buildId || round.buildId === `live-${round.id}` || !queries[index * 2 + 1]?.isPending,
            )
            .map((round): WorkerReview => {
              const preview = previews?.previews.find(
                (item) => item.ticket === round.ticket && item.buildId === round.buildId,
              );
              return preview
                ? { kind: 'preview', gameId: game.id, ...(game.title ? { gameTitle: game.title } : {}), preview, round }
                : { kind: 'round', gameId: game.id, ...(game.title ? { gameTitle: game.title } : {}), round };
            }),
          ...(!queries[index * 2]?.isPending ? (previews?.previews ?? []) : [])
            .filter(
              (preview) =>
                !(rounds?.rounds ?? []).some(
                  (round) => round.ticket === preview.ticket && round.buildId === preview.buildId,
                ),
            )
            .map((preview): WorkerReview => ({
              kind: 'standalone-preview',
              gameId: game.id,
              ...(game.title ? { gameTitle: game.title } : {}),
              preview,
            })),
        ];
      });
  const loading = queries.some((query) => query.isLoading);
  const history = useTaskReviewHistory(
    tasks.filter((task) => {
      const identity = task.identity;
      return identity.source === 'game' && games.some((game) => game.id === identity.game_id);
    }),
    reviews,
    creatorId,
    loading,
  );
  return {
    reviews: [...history.reviews, ...reviews],
    error: queries.some(unread) || history.error,
    loading: loading || history.loading,
  };
}
