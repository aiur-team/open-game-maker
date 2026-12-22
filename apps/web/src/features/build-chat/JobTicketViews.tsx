import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';

import { GlassPinnedNav, GlassSegmented } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { api } from '../../lib/api/client';
import { blobUrl } from '../../lib/blob-url';
import { untilAnswered, useCheckStands } from '../../routes/admin/last-answer';
import type { StreamedChatMessage } from './stream';
import { usePanelNavigation } from '../editor/panel-navigation';
import { TicketChatHeader, TicketChatTabs } from '../worker-builds/TicketChatHeader';
import type { TicketDetailView } from '../worker-builds/TicketDetail';
import { TicketWorkflow } from '../worker-builds/TicketWorkflow';
import { workflowPercent, type WorkflowView } from '../worker-builds/WorkflowProgress';

export function useJobTicketViews(
  job: MemberJob | undefined,
  heading: boolean,
  headerActions: ReactNode,
  visible?: boolean,
  messages: readonly StreamedChatMessage[] = [],
) {
  const viewId = useId();
  const { closeChat } = usePanelNavigation();
  const [tab, setTab] = useState<'chat' | 'ticket'>('chat');
  const { data: session } = useSession();
  const ticket = job?.aiurIssueNumber == null ? undefined : String(job.aiurIssueNumber);
  const creatorId = session?.user?.id;
  const sessionId = session?.session?.id;
  const scopeKey = JSON.stringify([creatorId, sessionId, job?.gameId, ticket, job?.id]);
  const editorHeader = !heading && visible !== undefined;
  // Closed, the panel editor still shows the chat's composer (#3329): no ticket header, and the thread's tab counts.
  const closed = editorHeader && !visible;
  const headerPercent = useEditorWorkflowPercent(
    job,
    ticket,
    creatorId,
    sessionId,
    viewId,
    Boolean(editorHeader && visible),
    tab,
  );
  // The board header's issue link (TicketChat.dc.html line 26), from the same ticket detail the Activity dialog reads.
  const detail = useQuery({
    queryKey: ['ticket-chat-detail', creatorId, sessionId, job?.gameId, ticket, viewId],
    enabled: Boolean(editorHeader && visible && creatorId && job && ticket),
    queryFn: ({ signal }) =>
      api<TicketDetailView>(`/games/${encodeURIComponent(job!.gameId)}/tickets/${encodeURIComponent(ticket!)}/detail`, {
        signal,
      }),
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: untilAnswered,
  });
  // The chat stays open when a refresh gets no answer, and so does its link (#3825).
  const linkStands = useCheckStands(scopeKey, detail, detail.isFetchedAfterMount && detail.isSuccess);
  const issueUrl = (linkStands && detail.data?.issueUrl) || undefined;
  useEffect(() => setTab('chat'), [scopeKey]);
  const opening = job?.plan.scope?.included;
  const request = opening?.length === 1 && opening[0]?.slice(0, 4000) === job?.plan.summary ? opening[0] : undefined;
  // The Edit pane is the #3149 ticket chat: the board's header, then full-width Messages/Ticket tabs.
  const navigation = closed ? undefined : editorHeader && ticket && job ? (
    <>
      <TicketChatHeader
        title={job.plan.title}
        percent={headerPercent}
        image={blobUrl(
          /* The board's header shows the request's latest still behind the title. */
          [...messages].reverse().find((message) => message.kind === 'image' && message.media)?.media?.id,
        )}
        conversationSlot
        issueUrl={issueUrl}
        onBack={closeChat}
      />
      <TicketChatTabs tab={tab} onTab={setTab} />
    </>
  ) : (
    (ticket || (!heading && headerActions)) && (
      <GlassPinnedNav className="build-chat-tabs">
        {ticket && (
          <GlassSegmented
            label="Conversation"
            value={tab}
            options={[
              { value: 'chat', label: 'Messages' },
              { value: 'ticket', label: 'Ticket' },
            ]}
            onValueChange={(value) => setTab(value === 'ticket' ? 'ticket' : 'chat')}
          />
        )}
        {!heading && headerActions}
      </GlassPinnedNav>
    )
  );
  const content = job && ticket && tab === 'ticket' && (!editorHeader || visible) && (
    <TicketWorkflow key={scopeKey} gameId={job.gameId} ticket={ticket} creatorId={creatorId} request={request} />
  );
  return {
    navigation,
    content,
    showChat: tab === 'chat' || !ticket || closed,
    ticketChat: Boolean(editorHeader && visible && ticket && job),
  };
}

function useEditorWorkflowPercent(
  job: MemberJob | undefined,
  ticket: string | undefined,
  creatorId: string | undefined,
  sessionId: string | undefined,
  viewId: string,
  visible: boolean,
  tab: 'chat' | 'ticket',
) {
  const scope = JSON.stringify([creatorId, sessionId, job?.gameId, ticket, job?.id, visible]);
  const identity = useRef({ scope, generation: 0 });
  if (identity.current.scope !== scope) identity.current = { scope, generation: identity.current.generation + 1 };
  const generation = identity.current.generation;
  const [lastChecked, setLastChecked] = useState<{ generation: number; percent: number }>();
  const workflow = useQuery({
    queryKey: ['ticket-workflow-header', creatorId, sessionId, job?.gameId, ticket, job?.id, viewId, generation],
    enabled: Boolean(visible && creatorId && job && ticket),
    queryFn: ({ signal }) =>
      api<{ workflow: WorkflowView | null }>(
        `/games/${encodeURIComponent(job!.gameId)}/tickets/${encodeURIComponent(ticket!)}/workflow`,
        { signal },
      ),
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: 30_000,
  });
  const { refetch } = workflow;
  useEffect(() => {
    if (visible && tab === 'ticket') void refetch();
  }, [visible, tab, refetch]);
  useEffect(() => {
    if (!visible || workflow.isError) setLastChecked(undefined);
    else if (workflow.isFetchedAfterMount && workflow.isSuccess && !workflow.isFetching) {
      const stages = workflow.data.workflow?.stages;
      setLastChecked(
        stages?.some((stage) => stage.status !== 'skipped')
          ? { generation, percent: workflowPercent(stages) }
          : undefined,
      );
    }
  }, [
    visible,
    generation,
    workflow.data,
    workflow.isError,
    workflow.isFetchedAfterMount,
    workflow.isFetching,
    workflow.isSuccess,
  ]);
  return visible && lastChecked?.generation === generation ? lastChecked.percent : undefined;
}
