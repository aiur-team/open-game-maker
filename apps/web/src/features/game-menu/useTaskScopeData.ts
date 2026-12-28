import { useQuery } from '@tanstack/react-query';
import type { CommandReviewEntry } from '@ogm/contracts/browser';
import { api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import type { Round } from '../../routes/review/RoundReviews';
import type { TaskContext } from './taskScopes';
import { taskHistory, type PreviewChange } from './taskHistory';
import { readSessionCommands, scopedAnswerKey } from '../worker-builds/useAnsweredReviews';

export function useTaskScopeData(
  context: TaskContext | undefined,
  creatorId: string | undefined,
  open: boolean,
  includeLedger: boolean,
) {
  const { data: session } = useSession();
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
    history: taskHistory(
      context,
      history.isError ? [] : (history.data?.rounds ?? []),
      !includeLedger || ledger.isError ? [] : (ledger.data?.reviews ?? []),
      history.isError ? [] : (history.data?.previewChanges ?? []),
      includeLedger && creatorId ? readSessionCommands(scopedAnswerKey(creatorId, session?.session?.id)) : [],
    ),
    historyLoading: history.isLoading || (includeLedger && ledger.isLoading),
    historyError: history.isError || (includeLedger && ledger.isError),
    retryHistory: () => {
      if (context?.ticket) void history.refetch();
      if (includeLedger && (context?.ticket || context?.jobId)) void ledger.refetch();
    },
  };
}
