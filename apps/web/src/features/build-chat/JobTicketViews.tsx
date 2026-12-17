import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';

import { GlassButton, GlassPinnedNav, GlassProgress, GlassSegmented } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { api, ApiError } from '../../lib/api/client';
import { ConversationReviews } from '../worker-builds/ConversationReviews';
import { TicketWorkflow } from '../worker-builds/TicketWorkflow';
import { workflowPercent, type WorkflowView } from '../worker-builds/WorkflowProgress';

export function useJobTicketViews(
  job: MemberJob | undefined,
  heading: boolean,
  headerActions: ReactNode,
  visible?: boolean,
) {
  const viewId = useId();
  const [tab, setTab] = useState<'chat' | 'ticket' | 'reviews'>('chat');
  const { data: session } = useSession();
  const ticket = job?.aiurIssueNumber == null ? undefined : String(job.aiurIssueNumber);
  const creatorId = session?.user?.id;
  const sessionId = session?.session?.id;
  const scopeKey = JSON.stringify([creatorId, sessionId, job?.gameId, ticket, job?.id]);
  const editorHeader = !heading && visible !== undefined;
  const headerPercent = useEditorWorkflowPercent(
    job,
    ticket,
    creatorId,
    sessionId,
    viewId,
    Boolean(editorHeader && visible),
    tab,
  );
  const { checkingReviews, canReadReviews, reviewAccessScope, beginReviewVisit } = useReviewScope({
    job,
    ticket,
    creatorId,
    scopeKey,
    viewId,
    enabled: tab === 'reviews',
    visible: editorHeader ? visible : undefined,
  });
  useEffect(() => setTab('chat'), [scopeKey]);
  const openReviews = () => {
    beginReviewVisit();
    setTab('reviews');
  };
  const opening = job?.plan.scope?.included;
  const request = opening?.length === 1 && opening[0]?.slice(0, 4000) === job?.plan.summary ? opening[0] : undefined;
  const navigation = (ticket || (!heading && headerActions)) && (
    <GlassPinnedNav className="build-chat-tabs">
      {editorHeader && ticket && job && (
        <div className="build-chat-ticket-heading">
          <div>
            <h2>{job.plan.title}</h2>
            {headerPercent !== undefined && <b>{headerPercent}%</b>}
          </div>
          {headerPercent !== undefined && <GlassProgress value={headerPercent} label="Ticket progress" />}
        </div>
      )}
      {ticket && (
        <GlassSegmented
          label="Conversation"
          value={tab === 'chat' ? 'chat' : 'ticket'}
          options={[
            { value: 'chat', label: 'Messages' },
            { value: 'ticket', label: 'Ticket' },
          ]}
          onValueChange={(value) => setTab(value === 'ticket' ? 'ticket' : 'chat')}
        />
      )}
      {!heading && headerActions}
    </GlassPinnedNav>
  );
  const content = job && ticket && (
    <>
      {tab === 'reviews' && (
        <GlassButton size="sm" onClick={() => setTab('ticket')}>
          Back to ticket
        </GlassButton>
      )}
      {tab === 'reviews' && checkingReviews && <p role="status">Loading reviews…</p>}
      {tab === 'reviews' && !checkingReviews && !canReadReviews && <p role="alert">Could not load these reviews.</p>}
      <div style={{ display: tab === 'reviews' && canReadReviews ? 'contents' : 'none' }}>
        {(reviewAccessScope === scopeKey || canReadReviews) && (
          <ConversationReviews
            key={scopeKey}
            gameId={job.gameId}
            ticket={ticket}
            creatorId={creatorId}
            jobId={job.id}
            visible={tab === 'reviews' && canReadReviews}
          />
        )}
      </div>
      {tab === 'ticket' && (!editorHeader || visible) && (
        <TicketWorkflow
          key={scopeKey}
          gameId={job.gameId}
          ticket={ticket}
          creatorId={creatorId}
          request={request}
          onReviews={openReviews}
        />
      )}
    </>
  );
  return { navigation, content, showChat: tab === 'chat' || !ticket };
}

function useReviewScope({
  job,
  ticket,
  creatorId,
  scopeKey,
  viewId,
  enabled,
  visible,
}: {
  job: MemberJob | undefined;
  ticket: string | undefined;
  creatorId: string | undefined;
  scopeKey: string;
  viewId: string;
  enabled: boolean;
  visible: boolean | undefined;
}) {
  const [reviewVisit, setReviewVisit] = useState(0);
  const [reviewAccessScope, setReviewAccessScope] = useState('');
  const visitScope = JSON.stringify([scopeKey, visible]);
  const visit = useRef({ scope: visitScope, generation: 0 });
  if (visit.current.scope !== visitScope)
    visit.current = { scope: visitScope, generation: visit.current.generation + 1 };
  const scope = useQuery({
    queryKey: ['job-ticket-review-scope', scopeKey, reviewVisit, viewId, visit.current.generation],
    enabled: Boolean(creatorId && job && ticket && enabled && visible !== false),
    queryFn: ({ signal }) =>
      api(`/games/${encodeURIComponent(job!.gameId)}/tickets/${encodeURIComponent(ticket!)}/conversation`, { signal }),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: 30_000,
    retry: false,
  });
  const checkingReviews =
    !scope.isFetchedAfterMount || Boolean(visible !== undefined && (!visible || scope.isFetching));
  const canReadReviews = !checkingReviews && (scope.isSuccess || isReviewScopeUnavailable(scope.error));
  useEffect(() => {
    if (canReadReviews) setReviewAccessScope(scopeKey);
  }, [canReadReviews, scopeKey]);
  return { checkingReviews, canReadReviews, reviewAccessScope, beginReviewVisit: () => setReviewVisit((n) => n + 1) };
}

function isReviewScopeUnavailable(error: unknown) {
  const body = error instanceof ApiError ? error.body : undefined;
  return (
    error instanceof ApiError &&
    error.status === 503 &&
    body !== null &&
    typeof body === 'object' &&
    'error' in body &&
    body.error === 'ticket_conversation_unavailable'
  );
}

function useEditorWorkflowPercent(
  job: MemberJob | undefined,
  ticket: string | undefined,
  creatorId: string | undefined,
  sessionId: string | undefined,
  viewId: string,
  visible: boolean,
  tab: 'chat' | 'ticket' | 'reviews',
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
