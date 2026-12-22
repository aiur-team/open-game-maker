import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api/client';
import { untilAnswered, useCheckStands } from '../../routes/admin/last-answer';
import type { ConversationTarget } from './review-conversation-target';
import type { TicketDetailView } from './TicketDetail';
import { workflowPercent, type WorkflowView } from './WorkflowProgress';

/** What the ticket chat header shows for a game ticket: workflow progress and the issue link. */
export function useTicketChatHeader(target: ConversationTarget, creatorId: string | undefined, activity: boolean) {
  const base =
    'source' in target
      ? undefined
      : `/games/${encodeURIComponent(target.gameId)}/tickets/${encodeURIComponent(target.ticket)}`;
  const query = activity ? '?activity=1' : '';
  const options = { enabled: Boolean(base && creatorId), retry: false as const, refetchOnMount: 'always' as const };
  const workflow = useQuery({
    ...options,
    queryKey: ['ticket-chat-workflow', creatorId, base, activity],
    queryFn: ({ signal }) => api<{ workflow: WorkflowView | null }>(`${base}/workflow${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const detail = useQuery({
    ...options,
    queryKey: ['ticket-chat-detail', creatorId, base, activity],
    queryFn: ({ signal }) => api<TicketDetailView>(`${base}/detail${query}`, { signal }),
    refetchInterval: untilAnswered,
  });
  // The chat stays open when a refresh gets no answer, and so do its progress and its link (#3825).
  const scope = JSON.stringify([creatorId, base, activity]);
  const progressStands = useCheckStands(scope, workflow, workflow.isFetchedAfterMount && workflow.isSuccess);
  const linkStands = useCheckStands(scope, detail, detail.isFetchedAfterMount && detail.isSuccess);
  const stages = progressStands ? workflow.data?.workflow?.stages : undefined;
  return {
    percent: stages?.some((stage) => stage.status !== 'skipped') ? workflowPercent(stages) : undefined,
    issueUrl: (linkStands && detail.data?.issueUrl) || undefined,
  };
}
