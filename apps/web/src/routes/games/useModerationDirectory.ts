import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { adminKeys, adminRequest } from '../admin/api';
import { mergeShowcase } from './showcase';
import type { GameSummary } from './types';

export type ModerationScope = { userId: string; sessionId: string | null };

const directoryKey = (scope: ModerationScope | undefined) =>
  [...adminKeys.games(), 'moderation-directory', scope?.userId, scope?.sessionId] as const;

export function useModerationDirectory(
  games: GameSummary[],
  scope: ModerationScope | undefined,
  selectedId: string | null,
) {
  const directory = useQuery({
    queryKey: directoryKey(scope),
    queryFn: ({ signal }) =>
      withDeadline(signal, async (requestSignal) => {
        const data = await adminRequest<{ games: GameSummary[] }>('/admin/games?includeDelisted=1', {
          signal: requestSignal,
        });
        return data.games;
      }),
    enabled: Boolean(scope),
    retry: false,
  });
  const denied = directory.error instanceof ApiError && [401, 403].includes(directory.error.status);
  const staffGames = scope && !denied ? directory.data : undefined;
  const library = useMemo(() => {
    if (!staffGames?.length) return mergeShowcase(games);
    const byId = new Map(games.map((game) => [game.id, game]));
    for (const game of staffGames) {
      // Keep a relisted spotlight open while the regular library refreshes its viewer permissions.
      if (!game.delistedAt && (game.id !== selectedId || byId.has(game.id))) continue;
      byId.set(game.id, {
        ...byId.get(game.id),
        ...game,
        canPlay: false,
        canEdit: false,
        canManageAccess: false,
        canManageRelease: false,
      });
    }
    return mergeShowcase([...byId.values()]);
  }, [games, selectedId, staffGames]);
  return {
    library,
    directoryFailed: Boolean(scope && directory.isError && !denied),
    retryDirectory: directory.refetch,
  };
}

/** Keep the selected game available while its listing change propagates to the library. */
export async function rememberModerationGame(client: QueryClient, scope: ModerationScope, game: GameSummary) {
  const queryKey = directoryKey(scope);
  await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<GameSummary[]>(queryKey, (old = []) => [...old.filter((item) => item.id !== game.id), game]);
}
