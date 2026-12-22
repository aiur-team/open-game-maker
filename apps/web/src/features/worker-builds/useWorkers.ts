import { useQueries } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import type { WorkerBuild } from './BuildTracker';

type Game = { id: string };
type WorkersPage = {
  workers: WorkerBuild[];
  cursor?: number;
  daemonUnavailable?: boolean;
  trackerStale?: boolean;
  completed?: Array<{ ticket: string; seq: number; at: string }>;
};
export type WorkerFeed = {
  gameId: string;
  cursor: number;
  completed: Array<{ ticket: string; seq: number; at: string }>;
};

// Each game daemon owns a distinct ticket namespace. Keep that identity when combining library results.
export function useWorkers(games: readonly Game[], currentGameId?: string, creatorId?: string, activityMode = false) {
  const selected = currentGameId ? games.filter((game) => game.id === currentGameId) : games;
  const queries = useQueries({
    queries: selected.map((game) => ({
      queryKey: ['game-workers', creatorId, game.id, activityMode],
      queryFn: () =>
        api<WorkersPage>(`/games/${encodeURIComponent(game.id)}/workers${activityMode ? '?activity=1' : ''}`),
      enabled: Boolean(creatorId),
      refetchInterval: 30_000,
      retry: false,
    })),
  });
  const activity = queries.flatMap((query, index) =>
    (query.isError ? [] : (query.data?.workers ?? [])).map((worker) => ({
      gameId: selected[index]!.id,
      worker,
    })),
  );
  const workers = activity.map(({ gameId, worker }) => ({ ...worker, ticket: `${gameId}:${worker.ticket}` }));
  const feeds: WorkerFeed[] = queries.flatMap((query, index) =>
    !query.isError && query.data
      ? [
          {
            gameId: selected[index]!.id,
            cursor: query.data.cursor ?? 0,
            completed: query.data.completed ?? [],
          },
        ]
      : [],
  );
  return {
    workers,
    activity,
    feeds,
    loading: queries.some((query) => query.isLoading),
    error: queries.some((query) => query.isError || query.data?.daemonUnavailable || query.data?.trackerStale),
    /** The games whose workers could not be read, so a screen can name them. */
    failed: queries.flatMap((query, index) =>
      query.isError || query.data?.daemonUnavailable || query.data?.trackerStale ? [selected[index]!.id] : [],
    ),
  };
}
