import { useQueries, type Query } from '@tanstack/react-query';
import { orDenied, untilAnswered } from '../../routes/admin/last-answer';
import { readList } from '../../lib/api/read-list';

export type PastTicket = {
  gameId: string;
  ticket: string;
  title: string;
  outcome: string;
  closedAt: string;
  url: string;
  jobId?: string | null;
};
export function usePastTickets(games: readonly { id: string }[], creatorId?: string) {
  const queries = useQueries({
    queries: games.map((game) => ({
      queryKey: ['completed-tickets', creatorId, game.id],
      enabled: Boolean(creatorId),
      queryFn: () =>
        orDenied(
          readList<{ tickets: Omit<PastTicket, 'gameId'>[]; stale?: boolean }>(
            `/games/${encodeURIComponent(game.id)}/tickets/completed`,
          ),
          { tickets: [] },
        ),
      refetchInterval: (query: Query<unknown>) => untilAnswered(query) || 60_000,
      retry: false,
    })),
  });
  return {
    tickets: creatorId
      ? queries
          .flatMap((query, index) =>
            (query.data?.tickets ?? []).map((ticket) => ({
              ...ticket,
              gameId: games[index]!.id,
            })),
          )
          .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
      : [],
    // A stale list is the last one the server read: at most the newest tasks are missing from it.
    error: queries.some(({ isError, data }) => isError || data?.denied || (data?.stale && data.tickets.length === 0)),
    loading: queries.some((query) => query.isLoading),
  };
}
