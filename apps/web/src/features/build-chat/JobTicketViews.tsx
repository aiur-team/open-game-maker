import { useEffect, useId, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MemberJob } from '@ogm/contracts';

import { GlassButton, GlassPinnedNav, GlassSegmented } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { api, ApiError } from '../../lib/api/client';
import { ConversationReviews } from '../worker-builds/ConversationReviews';
import { TicketWorkflow } from '../worker-builds/TicketWorkflow';

export function useJobTicketViews(job: MemberJob | undefined, heading: boolean, headerActions: ReactNode) {
  const viewId = useId();
  const [tab, setTab] = useState<'chat' | 'ticket' | 'reviews'>('chat');
  const [reviewVisit, setReviewVisit] = useState(0);
  const [reviewAccessScope, setReviewAccessScope] = useState('');
  const { data: session } = useSession();
  const ticket = job?.aiurIssueNumber == null ? undefined : String(job.aiurIssueNumber);
  const creatorId = session?.user?.id;
  const scopeKey = `${creatorId ?? ''}:${job?.gameId ?? ''}:${ticket ?? ''}`;
  const scope = useQuery({
    queryKey: ['job-ticket-review-scope', creatorId, job?.gameId, ticket, reviewVisit, viewId],
    enabled: Boolean(creatorId && job && ticket && tab === 'reviews'),
    queryFn: ({ signal }) =>
      api(`/games/${encodeURIComponent(job!.gameId)}/tickets/${encodeURIComponent(ticket!)}/conversation`, { signal }),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: 30_000,
    retry: false,
  });
  const error = scope.error instanceof ApiError ? scope.error : undefined;
  const body = error?.body;
  const unavailable =
    error?.status === 503 &&
    body !== null &&
    typeof body === 'object' &&
    'error' in body &&
    body.error === 'ticket_conversation_unavailable';
  const canReadReviews = scope.isFetchedAfterMount && (scope.isSuccess || unavailable);
  useEffect(() => {
    if (canReadReviews) setReviewAccessScope(scopeKey);
  }, [canReadReviews, scopeKey]);
  const openReviews = () => {
    setReviewVisit((visit) => visit + 1);
    setTab('reviews');
  };
  const opening = job?.plan.scope?.included;
  const request = opening?.length === 1 && opening[0]?.slice(0, 4000) === job?.plan.summary ? opening[0] : undefined;
  const navigation = (ticket || (!heading && headerActions)) && (
    <GlassPinnedNav className="build-chat-tabs">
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
      {tab === 'reviews' && !scope.isFetchedAfterMount && <p role="status">Loading reviews…</p>}
      {tab === 'reviews' && scope.isFetchedAfterMount && !canReadReviews && (
        <p role="alert">Could not load these reviews.</p>
      )}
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
      {tab === 'ticket' && (
        <TicketWorkflow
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
