import { useQuery } from '@tanstack/react-query';

import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { refetchOnWake } from '../../lib/awake';
import { untilAnswered } from '../admin/last-answer';
import { clearGamesDenial, denyGames, gamesDenialEpoch, gamesDenied, readGames, saveGames } from './gamesCache';
import type { GameSummary } from './types';

export const FRESH_MS = 60_000;

type GamesResponse = GameSummary[] | { games: GameSummary[] };

export function useGames(role: 'creator' | 'player' | undefined, refreshMs?: number) {
  const { data: session } = useSession();
  const userId = session?.user.id;
  return useQuery({
    queryKey: ['games', userId, role],
    enabled: role !== undefined,
    refetchInterval: (query) =>
      query.state.data?.some((game) => game.logoStatus === 'pending' || game.creationStatus === 'creating')
        ? 5000
        : untilAnswered(query) || (refreshMs ?? false),
    // The title fetched the list just before (WarmGames), and a player's list stays hidden while it is fetched again.
    staleTime: FRESH_MS,
    // Coming back to the app reads it again as before, however fresh the title left it.
    refetchOnWindowFocus: (query) =>
      refetchOnWake(query) && Date.now() - query.state.dataUpdatedAt > 10_000 ? 'always' : false,
    // A denied snapshot must be revalidated even if React Query still considers its old data fresh.
    ...(gamesDenied(userId, role) ? { staleTime: 0 } : {}),
    initialData: () => (role === 'creator' && !gamesDenied(userId) ? readGames(userId) : undefined),
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const epoch = gamesDenialEpoch(userId, role);
      try {
        const games = unwrapGames(await fetchGames(signal));
        if (!signal.aborted && epoch === gamesDenialEpoch(userId, role)) {
          clearGamesDenial(userId, role);
          if (role === 'creator') saveGames(userId, games);
        }
        return games;
      } catch (error) {
        if (!signal.aborted && error instanceof ApiError && [401, 403].includes(error.status)) {
          denyGames(userId, 'creator');
          denyGames(userId, 'player');
        }
        throw error;
      }
    },
  });
}

export async function fetchGames(signal: AbortSignal): Promise<GamesResponse> {
  return withDeadline(signal, (requestSignal) => api<GamesResponse>('/games', { signal: requestSignal }));
}

export function unwrapGames(response: GamesResponse): GameSummary[] {
  return Array.isArray(response) ? response : response.games;
}
