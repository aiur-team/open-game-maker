import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { api, type ApiInit } from '../../lib/api/client';
import { hasAdminError, isTransientAdminError } from '../admin/AdminError';

let visits = 0;

/**
 * Opens an invite. Without an answer the invite is still good, so it is opened again by itself: soon, then more slowly,
 * and at once when the connection or the person is back (#3912). The API lets the same person in a second time, also
 * when only its answer got lost. `failed` stays quiet about the first loss; `refused` is the API's own no. Every visit
 * asks anew, because the next one can be another account's; so does a new `navigation` to the page that is open.
 */
export function useInvite<T>(path: string | undefined, init?: ApiInit, navigation?: string) {
  const [visit] = useState(() => (visits += 1));
  const { data, errorUpdateCount, refetch } = useQuery({
    queryKey: ['invite', path, visit, navigation],
    enabled: path !== undefined,
    queryFn: async (): Promise<{ accepted?: T; refused?: unknown }> => {
      try {
        return { accepted: await api<T>(path!, { ...init, signal: AbortSignal.timeout(15_000) }) };
      } catch (error) {
        // After ten wrong room codes only the link helps (#3958), so asking again by itself is of no use.
        if (isTransientAdminError(error) && !hasAdminError(error, 429, 'rate_limited')) throw error;
        return { refused: error };
      }
    },
    refetchInterval: ({ state }) => state.error !== null && Math.min(1_000 * 2 ** (state.errorUpdateCount - 1), 15_000),
    /* Offline it fails at once instead of waiting without a word. */
    networkMode: 'always',
    refetchOnReconnect: true,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  return { ...data, failed: !data && errorUpdateCount > 1, again: () => void refetch() };
}
