import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import type { AllowlistResult } from './data';

/** What a game has decided about catalogue assets. Everything reads it here, so a thumbs-up shows everywhere at once. */
export function useAllowlist(gameId: string | undefined, enabled = true) {
  const user = useSession().data?.user.id;
  return useQuery({
    queryKey: ['allowlist', gameId, user],
    queryFn: ({ signal }) => api<AllowlistResult>(`/games/${encodeURIComponent(gameId!)}/assets/allowlist`, { signal }),
    enabled: enabled && gameId !== undefined,
    staleTime: 30_000,
    retry: false,
  });
}
