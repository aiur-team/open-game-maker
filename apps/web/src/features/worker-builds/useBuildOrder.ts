import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';

export function useBuildOrder(gameId: string | undefined, creatorId: string | undefined, selected: string | undefined) {
  const path = `/games/${encodeURIComponent(gameId ?? '')}/build-order`;
  const enabled = Boolean(creatorId && gameId);
  const features = useQuery({
    queryKey: ['build-order-features', creatorId, gameId],
    queryFn: ({ signal }) => api<{ features: string[] }>(path, { signal }),
    enabled,
    staleTime: 60_000,
  });
  const available = features.isError ? [] : (features.data?.features ?? []);
  const feature = selected && available.includes(selected) ? selected : available[0];
  const order = useQuery({
    queryKey: ['build-order', creatorId, gameId, feature],
    queryFn: ({ signal }) => api<object>(`${path}/${encodeURIComponent(feature ?? '')}`, { signal }),
    enabled: enabled && Boolean(feature),
    staleTime: 15_000,
  });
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
