import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { useCheckStands } from '../../routes/admin/last-answer';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';

/**
 * A game's published build orders and the selected one. While aiur is off none are published, and `plan` reads the steps
 * the game's planner filed instead (#3661). Only Build order asks for them: the other views count every task of a game.
 * `live` keeps that plan current while the view stays open, as the other Activity views are.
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
    queryFn: ({ signal }) => api<{ features: string[]; plan?: string; source?: 'off' }>(path, { signal }),
    enabled,
    staleTime: 60_000,
    refetchInterval: ({ state }) => (live && state.data?.source === 'off' ? 30_000 : false),
  });
  const off = features.data?.source === 'off';
  const listed = plan && features.data?.plan ? [features.data.plan] : (features.data?.features ?? []);
  // A refresh without an answer leaves the plan, and the chat opened from it, as they were (#3825).
  const listKnown = useCheckStands(JSON.stringify([creatorId, gameId]), features, !features.isError);
  const available = listKnown ? listed : [];
  const feature = selected && available.includes(selected) ? selected : available[0];
  const order = useQuery({
    queryKey: ['build-order', creatorId, gameId, feature],
    queryFn: ({ signal }) => api<object>(`${path}/${encodeURIComponent(feature ?? '')}`, { signal }),
    enabled: enabled && Boolean(feature),
    staleTime: 15_000,
    refetchInterval: live && off ? 30_000 : false,
  });
  const known = useCheckStands(JSON.stringify([creatorId, gameId, feature]), order, !order.isError);
  const parsed = order.data && known ? parseBuildOrder(order.data) : undefined;
  // Offline, a read waits without loading or failing, and Build order must not call that an empty plan or show nothing.
  const waiting = features.isPending || (Boolean(feature) && order.isPending);
  return {
    available,
    feature,
    document: parsed?.ok ? parsed.document : undefined,
    loading: plan ? waiting : features.isLoading || order.isLoading,
    error: features.isError || order.isError || parsed?.ok === false,
    retry: () => {
      if (features.isError) void features.refetch();
      if (order.isError || !features.isError) void order.refetch();
    },
  };
}
