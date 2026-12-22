import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../lib/api/client';
import type { AssetBrowserScope, AssetBrowserSurface } from '../glass/asset-browser/types';
import { catalogueTaxonomyThumbnails, thumbnailTaxonomyPath } from './taxonomy-thumbnails';

export function useBrowserThumbnails({
  game,
  user,
  scope,
  path,
  surface,
  hasResults,
}: {
  game?: { id: string };
  user?: string;
  scope: AssetBrowserScope;
  path: readonly string[];
  surface: AssetBrowserSurface | 'look';
  hasResults: boolean;
}) {
  const client = useQueryClient();
  const enabled =
    (Boolean(game) || surface === 'catalogue' || surface === 'look') &&
    !hasResults &&
    (path.length === 0 || thumbnailTaxonomyPath(path) !== undefined);
  const taxonomy = useQuery({
    queryKey: ['asset-browser-thumbnails', user, game?.id, scope],
    queryFn: async ({ signal }) => {
      try {
        return await (game
          ? api<unknown>(`/games/${encodeURIComponent(game.id)}/assets/taxonomy?scope=${scope}`, { signal })
          : catalogueTaxonomyThumbnails(signal));
      } catch (error) {
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          const otherScopes = {
            queryKey: ['asset-browser-thumbnails', user, ...(error.status === 401 ? [] : [game?.id])],
            predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
              queryKey[2] !== game?.id || queryKey[3] !== scope,
          };
          await client.cancelQueries(otherScopes);
          client.setQueriesData(otherScopes, null);
          await client.invalidateQueries({ ...otherScopes, refetchType: 'none' });
          return null;
        }
        throw error;
      }
    },
    enabled: enabled && Boolean(user),
    staleTime: 30_000,
    retry: false,
  });
  return [taxonomy, enabled] as const;
}
