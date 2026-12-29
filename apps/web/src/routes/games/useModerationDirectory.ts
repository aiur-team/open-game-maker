import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ApiError, studioAway } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { adminKeys, adminRequest } from '../admin/api';
import { untilAnswered } from '../admin/last-answer';
import type { AdminGame } from '../admin/types';
import { mergeShowcase } from './showcase';
import type { GameSummary } from './types';

export type ModerationScope = { userId: string; sessionId: string | null };
type ModerationGame = GameSummary & Partial<Pick<AdminGame, 'publishedVersion'>>;

const directoryKey = (scope: ModerationScope | undefined) =>
  [...adminKeys.games(), 'moderation-directory', scope?.userId, scope?.sessionId] as const;

// Hosts running in the prod role do not mount studio admin routes and answer 404 not_found; ask once per client.
const unavailableClients = new WeakSet<QueryClient>();

function isRouteMissing(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    typeof error.body === 'object' &&
    error.body !== null &&
    'error' in error.body &&
    error.body.error === 'not_found'
  );
}

export function useModerationDirectory(
  games: GameSummary[],
  scope: ModerationScope | undefined,
  selectedId: string | null,
  failedLibraryDataUpdatedAt?: number,
) {
  const client = useQueryClient();
  const unavailable = unavailableClients.has(client);
  const directory = useQuery({
    queryKey: directoryKey(scope),
    queryFn: ({ signal }) =>
      withDeadline(signal, async (requestSignal) => {
        try {
          const data = await adminRequest<{ games: ModerationGame[] }>('/admin/games?includeDelisted=1', {
            signal: requestSignal,
          });
          return data.games;
        } catch (error) {
          if (isRouteMissing(error)) {
            unavailableClients.add(client);
            return [];
          }
          throw error;
        }
      }),
    enabled: Boolean(scope) && !unavailable,
    refetchInterval: untilAnswered,
    retry: false,
  });
  const denied = directory.error instanceof ApiError && [401, 403].includes(directory.error.status);
  const staffGames = scope && !denied && !unavailable ? directory.data : undefined;
  const newerStaffSnapshot =
    failedLibraryDataUpdatedAt !== undefined && directory.dataUpdatedAt >= failedLibraryDataUpdatedAt;
  const library = useMemo(() => {
    if (!staffGames?.length) return mergeShowcase(games);
    const byId = new Map(games.map((game) => [game.id, game]));
    for (const game of staffGames) {
      const regularGame = byId.get(game.id);
      // Keep the selected game's moderation state current while the library revalidates viewer permissions.
      if (!game.delistedAt) {
        if (game.id !== selectedId) continue;
        if (regularGame && (!newerStaffSnapshot || regularGame.releaseState === game.releaseState)) continue;
      }
      byId.set(game.id, {
        ...regularGame,
        ...game,
        canPlay: false,
        canEdit: false,
        canManageAccess: false,
        canManageRelease: false,
      });
    }
    return mergeShowcase([...byId.values()]);
  }, [games, newerStaffSnapshot, selectedId, staffGames]);
  return {
    library,
    publishedVersion: staffGames?.find((game) => game.id === selectedId)?.publishedVersion,
    directoryFailed: Boolean(scope && directory.isError && !denied && !unavailable),
    studioAway: studioAway(directory.error),
    retryDirectory: directory.refetch,
  };
}

/** Keep the selected game available while its listing change propagates to the library. */
export async function rememberModerationGame(client: QueryClient, scope: ModerationScope, game: GameSummary) {
  const queryKey = directoryKey(scope);
  await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<ModerationGame[]>(queryKey, (old = []) => [
    ...old.filter((item) => item.id !== game.id),
    { ...game, publishedVersion: old.find((item) => item.id === game.id)?.publishedVersion },
  ]);
}
