import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { adminKeys, adminRequest } from '../admin/api';
import { mergeShowcase } from './showcase';
import type { GameSummary } from './types';

export type ModerationScope = { userId: string; sessionId: string | null };

const directoryKey = (scope: ModerationScope | undefined) =>
  [...adminKeys.games(), 'delisted', scope?.userId, scope?.sessionId] as const;

export function useModerationDirectory(games: GameSummary[], scope: ModerationScope | undefined) {
  const directory = useQuery({
    queryKey: directoryKey(scope),
    queryFn: ({ signal }) =>
      withDeadline(signal, async (requestSignal) => {
        const data = await adminRequest<{ games: GameSummary[] }>('/admin/games?includeDelisted=1', {
          signal: requestSignal,
        });
        return data.games.filter((game) => game.delistedAt);
      }),
    enabled: Boolean(scope),
    retry: false,
  });
  const denied = directory.error instanceof ApiError && [401, 403].includes(directory.error.status);
  const delisted = scope && !denied ? directory.data : undefined;
  const library = useMemo(() => {
    if (!delisted?.length) return mergeShowcase(games);
    const byId = new Map(games.map((game) => [game.id, game]));
    for (const game of delisted) {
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
  }, [games, delisted]);
  return {
    library,
    directoryFailed: Boolean(scope && directory.isError && !denied),
    retryDirectory: directory.refetch,
  };
}

/** Put the game in its new source before the active library refetch drops the selected card. */
export async function rememberDelistedGame(client: QueryClient, scope: ModerationScope, game: GameSummary) {
  const queryKey = directoryKey(scope);
  await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<GameSummary[]>(queryKey, (old = []) => [...old.filter((item) => item.id !== game.id), game]);
}

export async function forgetDelistedGame(client: QueryClient, scope: ModerationScope, id: string) {
  const queryKey = directoryKey(scope);
  await client.cancelQueries({ queryKey, exact: true });
  client.setQueryData<GameSummary[]>(queryKey, (old) => old?.filter((game) => game.id !== id));
}
