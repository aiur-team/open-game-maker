import { useQueries, useQuery } from '@tanstack/react-query';
import type { CommandReviewEntry } from '@ogm/contracts/browser';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import type { Round } from '../../routes/review/RoundReviews';
import type { TaskContext, TaskSection } from './taskScopes';
import { taskHistory, type PreviewChange } from './taskHistory';
import { readSessionCommands, scopedAnswerKey } from '../worker-builds/useAnsweredReviews';

export function useTaskScopeData(
  gameIds: readonly string[],
  context: TaskContext | undefined,
  creatorId: string | undefined,
  open: boolean,
  includeLedger: boolean,
) {
  const { data: session } = useSession();
  const orders = useQueries({
    queries: gameIds.map((gameId) => ({
      queryKey: ['task-build-order', creatorId, session?.session?.id, gameId],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<object>(`/games/${encodeURIComponent(gameId)}/build-activity/build-order`, {
          signal,
          expectedUserId: creatorId,
        }),
      enabled: open && Boolean(creatorId),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const sections = new Map<string, TaskSection>();
  orders.forEach((query, index) => {
    if (query.isError || !query.data) return;
    const parsed = parseBuildOrder(query.data);
    if (!parsed.ok) return;
    const order = parsed.document;
    for (const ticket of order.tickets) {
      if (ticket.number === null) continue;
      const feature = order.features.find((item) => item.key === ticket.feature);
      const epic = order.epics.find((item) => item.key === (ticket.epic ?? feature?.epic));
      sections.set(`${gameIds[index]}:${ticket.number}`, {
        ...(feature ? { part: feature.title } : {}),
        ...(epic ? { section: epic.title } : {}),
      });
    }
  });
  const history = useQuery({
    queryKey: ['game-review-rounds', context?.gameId, creatorId, 'task-history', session?.session?.id, context?.ticket],
    queryFn: ({ signal }) =>
      api<{ rounds: Round[]; previewChanges?: PreviewChange[] }>(
        `/games/${encodeURIComponent(context!.gameId)}/review-rounds?includeGameplay=1&historyTicket=${encodeURIComponent(context!.ticket!)}`,
        { signal, expectedUserId: creatorId },
      ),
    enabled: open && Boolean(creatorId && context?.gameId && context.ticket),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
  const ledger = useQuery({
    queryKey: ['game-commands', context?.gameId, 'task-ledger', creatorId, session?.session?.id],
    queryFn: ({ signal }) =>
      api<{ reviews: CommandReviewEntry[] }>(`/games/${encodeURIComponent(context!.gameId)}/reviews`, {
        signal,
        expectedUserId: creatorId,
      }),
    enabled: open && includeLedger && Boolean(creatorId && context?.gameId && (context.ticket || context.jobId)),
    refetchInterval: 30_000,
    retry: false,
  });
  return {
    sections,
    history: taskHistory(
      context,
      history.isError ? [] : (history.data?.rounds ?? []),
      !includeLedger || ledger.isError ? [] : (ledger.data?.reviews ?? []),
      history.isError ? [] : (history.data?.previewChanges ?? []),
      includeLedger && creatorId ? readSessionCommands(scopedAnswerKey(creatorId, session?.session?.id)) : [],
    ),
    orderError: orders.some(
      (order) => order.isError || (order.data && !isEmptyOrder(order.data) && !parseBuildOrder(order.data).ok),
    ),
    retryOrders: () => {
      for (const order of orders) void order.refetch();
    },
    historyLoading: history.isLoading || (includeLedger && ledger.isLoading),
    historyError: history.isError || (includeLedger && ledger.isError),
    retryHistory: () => {
      if (context?.ticket) void history.refetch();
      if (includeLedger && (context?.ticket || context?.jobId)) void ledger.refetch();
    },
  };
}

// The Activity API returns this small sentinel for games without a build order.
function isEmptyOrder(value: object): boolean {
  const doc = value as { contract?: string; contract_version?: number; tickets?: unknown[]; features?: unknown[] };
  return (
    doc.contract === 'aiur.build_order' &&
    doc.contract_version === 1 &&
    Array.isArray(doc.tickets) &&
    doc.tickets.length === 0 &&
    Array.isArray(doc.features) &&
    doc.features.length === 0
  );
}
