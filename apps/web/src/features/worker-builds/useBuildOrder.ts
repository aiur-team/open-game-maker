import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';

/**
 * A game's published build orders and the selected one. `plan` adds the one OGM publishes itself while aiur is off
 * (#3661), which only Build order shows: the other views count every task, and the plan is just its own steps. `live`
 * keeps that plan current while the view stays open, as the other Activity views are.
 */
export function useBuildOrder(
  gameId: string | undefined,
  creatorId: string | undefined,
  selected: string | undefined,
  { plan = false, live = false }: { plan?: boolean; live?: boolean } = {},
) {
  const path = `/games/${encodeURIComponent(gameId ?? '')}/build-order`;
  const enabled = Boolean(creatorId && gameId);
  const features = useQuery({
    queryKey: ['build-order-features', creatorId, gameId],
    queryFn: ({ signal }) => api<{ features: string[]; source?: 'off' }>(path, { signal }),
    enabled,
    staleTime: 60_000,
    refetchInterval: ({ state }) => (live && state.data?.source === 'off' ? 30_000 : false),
  });
  const off = features.data?.source === 'off';
  const available = features.isError || (off && !plan) ? [] : (features.data?.features ?? []);
  const feature = selected && available.includes(selected) ? selected : available[0];
  const order = useQuery({
    queryKey: ['build-order', creatorId, gameId, feature],
    queryFn: ({ signal }) => api<object>(`${path}/${encodeURIComponent(feature ?? '')}`, { signal }),
    enabled: enabled && Boolean(feature),
    staleTime: 15_000,
    refetchInterval: live && off ? 30_000 : false,
  });
  const parsed = order.data && !order.isError ? parseBuildOrder(order.data) : undefined;
  return {
    available,
    feature,
    document: parsed?.ok ? parsed.document : undefined,
    // Offline, the first read waits without loading or failing, and Build order must not call that an empty plan.
    loading: features.isLoading || order.isLoading || (plan && features.isPending),
    error: features.isError || order.isError || parsed?.ok === false,
    retry: () => void (features.isError ? features.refetch() : order.refetch()),
  };
}
