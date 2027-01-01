import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';
import { REVIEW_LIST_MS, withDeadline } from '../../lib/api/deadline';

export type Preview = {
  ticket: string;
  buildId: string;
  createdAt: string;
  pendingMessage?: string;
  title?: string;
  question?: string;
};
export const previewsKey = (gameId: string) => ['game-previews', gameId] as const;

export function usePreviews(gameId: string, enabled = true) {
  return useQuery({
    queryKey: previewsKey(gameId),
    queryFn: ({ signal }) =>
      withDeadline(
        signal,
        (requestSignal) =>
          api<{ previews: Preview[] }>(`/games/${encodeURIComponent(gameId)}/previews`, { signal: requestSignal }),
        REVIEW_LIST_MS,
      ),
    refetchInterval: 30_000,
    retry: false,
    enabled,
  });
}
