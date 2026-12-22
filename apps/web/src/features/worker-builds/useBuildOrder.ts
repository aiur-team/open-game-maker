import { useQueries, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';

const orderPath = (gameId: string | undefined) => `/games/${encodeURIComponent(gameId ?? '')}/build-order`;
const featuresQuery = (gameId: string | undefined, creatorId: string | undefined) => ({
  queryKey: ['build-order-features', creatorId, gameId],
  queryFn: ({ signal }: { signal: AbortSignal }) => api<{ features: string[] }>(orderPath(gameId), { signal }),
  enabled: Boolean(creatorId && gameId),
  staleTime: 60_000,
});
const documentQuery = (gameId: string | undefined, creatorId: string | undefined, feature: string | undefined) => ({
  queryKey: ['build-order', creatorId, gameId, feature],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<object>(`${orderPath(gameId)}/${encodeURIComponent(feature ?? '')}`, { signal }),
  enabled: Boolean(creatorId && gameId && feature),
  staleTime: 15_000,
});

export function useBuildOrder(gameId: string | undefined, creatorId: string | undefined, selected: string | undefined) {
  const features = useQuery(featuresQuery(gameId, creatorId));
  const available = features.isError ? [] : (features.data?.features ?? []);
  const feature = selected && available.includes(selected) ? selected : available[0];
  const order = useQuery(documentQuery(gameId, creatorId, feature));
  const parsed = order.data && !order.isError ? parseBuildOrder(order.data) : undefined;
  return {
    available,
    feature,
    document: parsed?.ok ? parsed.document : undefined,
    loading: features.isLoading || order.isLoading,
    error: features.isError || order.isError || parsed?.ok === false,
    retry: () => void (features.isError ? features.refetch() : order.refetch()),
  };
}

/** One task and the build order that plans it, whichever of the game's build orders that is. */
export function useTaskOrder(gameId: string, ticket: string, creatorId: string | undefined) {
  const features = useQuery(featuresQuery(gameId, creatorId));
  const orders = useQueries({
    queries: (features.isError ? [] : (features.data?.features ?? [])).map((feature) => ({
      ...documentQuery(gameId, creatorId, feature),
      select: parseBuildOrder,
    })),
  });
  for (const { data, isError } of orders) {
    if (isError || !data?.ok) continue;
    const planned = data.document.tickets.filter(({ number }) => String(number) === ticket);
    // An umbrella can share its number with the work it holds; the work is the task.
    const item = planned.find(({ kind }) => kind !== 'umbrella' && kind !== 'capstone') ?? planned[0];
    if (item) return { order: data.document, item };
  }
  return {};
}
