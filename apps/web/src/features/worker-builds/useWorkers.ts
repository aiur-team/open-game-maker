import { useQueries } from '@tanstack/react-query';
import { orDenied } from '../../routes/admin/last-answer';
import type { WorkerBuild } from './BuildTracker';
import { shownWork, useRunningWork } from './running-work';
import { readList } from '../../lib/api/read-list';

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
  const project = useRunningWork();
  const queries = useQueries({
    queries: selected.map((game) => ({
      queryKey: ['game-workers', creatorId, game.id, activityMode],
      queryFn: () =>
        orDenied(
          readList<WorkersPage>(`/games/${encodeURIComponent(game.id)}/workers${activityMode ? '?activity=1' : ''}`),
          { workers: [] },
        ),
      enabled: Boolean(creatorId),
      refetchInterval: 30_000,
      retry: false,
    })),
  });
  const activity = queries.flatMap((query, index) =>
    (query.data?.workers ? shownWork(selected[index]!.id, query.data, query.dataUpdatedAt, project) : []).map(
      (worker) => ({
        gameId: selected[index]!.id,
        worker,
      }),
    ),
  );
  const workers = activity.map(({ gameId, worker }) => ({ ...worker, ticket: `${gameId}:${worker.ticket}` }));
  const feeds: WorkerFeed[] = queries.flatMap((query, index) =>
    query.data && !query.data.denied
      ? [
          {
            gameId: selected[index]!.id,
            cursor: query.data.cursor ?? 0,
            completed: query.data.completed ?? [],
          },
        ]
      : [],
  );
  /** The games whose workers could not be read, so a screen can name them. Without an answer the last ones still count. */
  const failed = queries.flatMap(({ isError, data }, index) =>
    (data ? data.denied || data.daemonUnavailable || data.trackerStale : isError) ? [selected[index]!.id] : [],
  );
  return {
    workers,
    activity,
    feeds,
    loading: queries.some((query) => query.isLoading),
    error: failed.length > 0 || queries.some((query) => query.isError),
    failed,
    /** Whether any game's workers were never read: a list that only got no answer since is not one. */
    unread: failed.length > 0,
  };
}
