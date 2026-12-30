import { useQueries, useQuery } from '@tanstack/react-query';
import { readList } from '../../lib/api/read-list';
import { untilAnswered, useCheckStands } from '../../routes/admin/last-answer';
import { useAccessGrant } from './access-grant';
import { rankedBuildOrderEnabled } from './ranked-order';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';

const orderPath = (gameId: string | undefined) => `/games/${encodeURIComponent(gameId ?? '')}/build-order`;
const featuresQuery = (gameId: string | undefined, creatorId: string | undefined) => ({
  queryKey: ['build-order-features', creatorId, gameId],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    readList<{ features: string[]; plan?: string; source?: 'off' }>(orderPath(gameId), { signal }),
  enabled: Boolean(creatorId && gameId),
  staleTime: 60_000,
});
const documentQuery = (gameId: string | undefined, creatorId: string | undefined, feature: string | undefined) => ({
  queryKey: ['build-order', creatorId, gameId, feature],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    readList<object>(`${orderPath(gameId)}/${encodeURIComponent(feature ?? '')}`, { signal }),
  enabled: Boolean(creatorId && gameId && feature),
  staleTime: 15_000,
});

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
  const features = useQuery({
    ...featuresQuery(gameId, creatorId),
    /* A read without an answer is asked again, or Activity would speak of the gap for good (#3890). */
    refetchInterval: (query) => untilAnswered(query) || (live && query.state.data?.source === 'off' ? 30_000 : false),
  });
  const off = features.data?.source === 'off';
  const listed = plan && features.data?.plan ? [features.data.plan] : (features.data?.features ?? []);
  // A refresh without an answer leaves the plan, and the chat opened from it, as they were (#3825).
  const listKnown = useCheckStands(JSON.stringify([creatorId, gameId]), features, !features.isError);
  const available = listKnown ? listed : [];
  const feature = selected && available.includes(selected) ? selected : available[0];
  const order = useQuery({
    ...documentQuery(gameId, creatorId, feature),
    refetchInterval: (query) => untilAnswered(query) || (live && off ? 30_000 : false),
  });
  const known = useCheckStands(JSON.stringify([creatorId, gameId, feature]), order, !order.isError);
  const grant = useAccessGrant(
    creatorId && gameId ? JSON.stringify([creatorId, gameId]) : undefined,
    rankedBuildOrderEnabled() && listKnown && known,
  );
  const parsed = order.data && known ? parseBuildOrder(order.data) : undefined;
  // Offline, a read waits without loading or failing, and Build order must not call that an empty plan or show nothing.
  const waiting = features.isPending || (Boolean(feature) && order.isPending);
  return {
    available,
    feature,
    document: parsed?.ok ? parsed.document : undefined,
    /* What the server said, for the comparison that also takes an answer this reader refuses (#4797). */
    answer: known ? order.data : undefined,
    grant,
    unreadable: parsed?.ok === false && !features.isError && !order.isError,
    /* With no game picked the reads are switched off, which counts as pending too. */
    loading: plan ? waiting : Boolean(gameId) && waiting,
    error: features.isError || order.isError || parsed?.ok === false,
    retry: () => {
      if (features.isError) void features.refetch();
      if (order.isError || !features.isError) void order.refetch();
    },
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
