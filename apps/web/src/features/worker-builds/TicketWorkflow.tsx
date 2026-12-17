import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';

import { GlassButton, GlassPane } from '../../components/glass';
import { api } from '../../lib/api/client';
import { WorkflowProgress, type WorkflowView } from './WorkflowProgress';

type Timeline = { at: string; kind: string; label: string | null; quote: string | null }[];

const EVENT: Record<string, string> = {
  round_started: 'Round started',
  pr_opened: 'Build opened',
  ci: 'Checks',
  handoff: 'Ready for review',
  creator_verdict: 'Your verdict',
  rework: 'Rework',
  pr_merged: 'Merged',
  claim_released: 'Paused',
  error: 'Stopped',
  closed: 'Closed',
};

export function TicketWorkflow({
  gameId,
  ticket,
  creatorId,
  activity = false,
  request,
  onReviews,
}: {
  gameId: string;
  ticket: string;
  creatorId?: string;
  activity?: boolean;
  request?: string;
  onReviews?(): void;
}) {
  const viewId = useId();
  const base = `/games/${encodeURIComponent(gameId)}/tickets/${encodeURIComponent(ticket)}`;
  const query = activity ? '?activity=1' : '';
  const options = {
    enabled: Boolean(creatorId),
    staleTime: 0,
    retry: false as const,
    refetchOnMount: 'always' as const,
  };
  const workflow = useQuery({
    ...options,
    queryKey: ['ticket-workflow', creatorId, gameId, ticket, activity, viewId],
    queryFn: ({ signal }) => api<{ workflow: WorkflowView | null }>(`${base}/workflow${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const detail = useQuery({
    ...options,
    queryKey: ['ticket-workflow-timeline', creatorId, gameId, ticket, activity, viewId],
    queryFn: ({ signal }) => api<{ timeline: Timeline }>(`${base}/timeline${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const loaded = workflow.isFetchedAfterMount && workflow.isSuccess;
  const history = detail.isFetchedAfterMount && detail.isSuccess ? detail.data.timeline : undefined;
  if (!creatorId) return <p role="status">Waiting for your session…</p>;
  return (
    <div className="ticket-workflow" aria-label="Ticket details">
      {!workflow.isFetchedAfterMount && (
        <GlassPane className="workflow-card workflow-loading" role="status">
          Loading workflow…
        </GlassPane>
      )}
      {workflow.isFetchedAfterMount && workflow.isError && (
        <GlassPane className="workflow-card workflow-message" role="alert">
          <p>Could not load workflow progress.</p>
          <GlassButton size="sm" aria-label="Retry workflow" onClick={() => void workflow.refetch()}>
            Retry
          </GlassButton>
        </GlassPane>
      )}
      {loaded &&
        (workflow.data.workflow ? (
          <WorkflowProgress workflow={workflow.data.workflow} request={request} />
        ) : (
          <GlassPane className="workflow-card workflow-message">
            <p>No workflow is available for this ticket yet.</p>
          </GlassPane>
        ))}
      {/* The Activity conversation keeps its existing Reviews view; the Edit chat pane has none (Kevin, #2954 r3). */}
      {onReviews && (
        <GlassButton size="sm" className="ticket-workflow-reviews" onClick={onReviews}>
          Reviews
        </GlassButton>
      )}
      <section aria-label="Ticket timeline">
        <h3>Ticket timeline</h3>
        {!detail.isFetchedAfterMount && <p role="status">Loading timeline…</p>}
        {detail.isFetchedAfterMount && detail.isError && (
          <div role="alert">
            <p>Could not load the ticket timeline.</p>
            <GlassButton size="sm" aria-label="Retry timeline" onClick={() => void detail.refetch()}>
              Retry
            </GlassButton>
          </div>
        )}
        {history?.length === 0 && <p>No activity yet.</p>}
        {history && history.length > 0 && (
          <GlassPane className="workflow-card">
            <ol className="ticket-workflow-timeline">
              {[...history].reverse().map((entry, index) => (
                <li key={`${entry.at}:${index}`}>
                  {/* The board's 48px column shows the time; the full date stays in the tooltip. */}
                  <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>
                    {new Date(entry.at).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                      hourCycle: 'h23',
                    })}
                  </time>
                  <span>{entry.label ?? EVENT[entry.kind] ?? entry.kind.replaceAll('_', ' ')}</span>
                  {entry.quote && <blockquote>{entry.quote}</blockquote>}
                </li>
              ))}
            </ol>
          </GlassPane>
        )}
      </section>
    </div>
  );
}
