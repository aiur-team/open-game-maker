import { useQuery } from '@tanstack/react-query';

import { getGame, type GameMetadata } from '../../features/editor/api';
import type { useSession } from '../../lib/api/session';

const LOADING_LOGO_REFRESH_MS = 5000;

/**
 * The game read again while its logo is still being made, for the loading page to show it as soon as it is there.
 * A refresh can fail without changing the active frame's access or build.
 */
export function useFreshLoadingArt(
  gameId: string,
  session: ReturnType<typeof useSession>['data'],
  game: { data?: GameMetadata; isError: boolean; isFetchedAfterMount: boolean },
  loading: boolean,
) {
  const pending = game.isFetchedAfterMount && !game.isError && game.data?.logoStatus === 'pending';
  const art = useQuery({
    queryKey: ['game-loading-art', gameId, session?.user?.id, session?.session?.id],
    queryFn: () => getGame(gameId),
    enabled: pending && loading,
    initialData: null,
    staleTime: LOADING_LOGO_REFRESH_MS,
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      !state.data || state.data.logoStatus === 'pending' ? LOADING_LOGO_REFRESH_MS : false,
  });
  return pending ? art.data : null;
}
