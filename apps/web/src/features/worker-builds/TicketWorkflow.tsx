import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';

import { GlassButton } from '../../components/glass';
import { api } from '../../lib/api/client';
import { TicketModel } from '../energy/TicketModel';
import type { TicketDetailView } from './TicketDetail';
import { TicketTask } from './TicketTask';
import { VisualUpdates } from './VisualUpdates';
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

/* The board bolds the stage an event names: "<b>Prototype</b> approved" (WorkflowProgress.dc.html line 121). */
function TimelineLabel({ text }: { text: string }) {
  const stage = /^(Mock|Prototype|Build|Check)(?=\s)/u.exec(text)?.[0];
  return (
    <span>
      {stage ? (
        <>
          <b>{stage}</b>
          {text.slice(stage.length)}
        </>
      ) : (
        text
      )}
    </span>
  );
}

export function TicketWorkflow({
  gameId,
  ticket,
  creatorId,
  activity = false,
  request,
  title,
}: {
  gameId: string;
  ticket: string;
  creatorId?: string;
  activity?: boolean;
  request?: string;
  title?: string;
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
    queryFn: ({ signal }) =>
      api<{ workflow: WorkflowView | null; source?: 'off' }>(`${base}/workflow${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const detail = useQuery({
    ...options,
    queryKey: ['ticket-workflow-timeline', creatorId, gameId, ticket, activity, viewId],
    queryFn: ({ signal }) => api<{ timeline: Timeline; source?: 'off' }>(`${base}/timeline${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const loaded = workflow.isFetchedAfterMount && workflow.isSuccess;
  const failed = workflow.isFetchedAfterMount && workflow.isError;
  // With aiur off no workflow is recorded, so the ticket's own detail says what it asks for and where it stands (#3661).
  const off = loaded && workflow.data.source === 'off' && !workflow.data.workflow;
  const taskRead = useQuery({
    ...options,
    enabled: options.enabled && off,
    queryKey: ['ticket-workflow-task', creatorId, gameId, ticket, activity, viewId],
    queryFn: ({ signal }) => api<TicketDetailView>(`${base}/detail${query}`, { signal }),
    refetchInterval: 30_000,
  });
  const task = off && taskRead.isFetchedAfterMount && taskRead.isSuccess ? taskRead.data : undefined;
  const taskFailed = off && taskRead.isFetchedAfterMount && taskRead.isError;
  const history = detail.isFetchedAfterMount && detail.isSuccess ? detail.data.timeline : undefined;
  // aiur records the timeline: while it is off there is none to show, which is not the same as no activity.
  const timelineOff = history?.length === 0 && detail.data?.source === 'off';
  if (!creatorId) return <p role="status">Waiting for your session…</p>;
  return (
    <div className="ticket-workflow ticket-scroll" aria-label="Ticket details">
      {/* WorkflowProgress.dc.html line 102: this ticket's model sits above the workflow. */}
      <TicketModel gameId={gameId} ticket={ticket} title={title} activity={activity} />
      {((!loaded && !failed) || (off && !task && !taskFailed)) && (
        <div className="workflow-state state-loading ogm-glass-pane pane state-message" role="status">
          Loading workflow…
        </div>
      )}
      {failed && (
        <div className="workflow-state state-error ogm-glass-pane pane state-message" role="alert">
          <p>Could not load workflow progress.</p>
          <GlassButton size="sm" className="btn sm" aria-label="Retry workflow" onClick={() => void workflow.refetch()}>
            Retry
          </GlassButton>
        </div>
      )}
      {taskFailed && (
        <div className="workflow-state state-error ogm-glass-pane pane state-message" role="alert">
          <p>Could not load this ticket.</p>
          <GlassButton size="sm" className="btn sm" aria-label="Retry ticket" onClick={() => void taskRead.refetch()}>
            Retry
          </GlassButton>
        </div>
      )}
      {task && <TicketTask task={task} request={request} />}
      {loaded &&
        !off &&
        (workflow.data.workflow ? (
          <WorkflowProgress workflow={workflow.data.workflow} request={request} />
        ) : (
          <div className="ogm-glass-pane pane state-message">
            <p>No workflow is available for this ticket yet.</p>
          </div>
        ))}
      {/* WorkflowProgress.dc.html line 121: `.ticket-section` with the `.well.timeline` of `.event` rows. */}
      <section className="ticket-section" aria-label="Ticket timeline" hidden={timelineOff}>
        <h3 className="section-title">Ticket timeline</h3>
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
          <ol className="well timeline">
            {[...history].reverse().map((entry, index) => (
              <li key={`${entry.at}:${index}`} className="event">
                {/* The board's 48px column shows the time; the full date stays in the tooltip. */}
                <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>
                  {new Date(entry.at).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                    hourCycle: 'h23',
                  })}
                </time>
                <TimelineLabel text={entry.label ?? EVENT[entry.kind] ?? entry.kind.replaceAll('_', ' ')} />
                {entry.quote && <blockquote>{entry.quote}</blockquote>}
              </li>
            ))}
          </ol>
        )}
      </section>
      <VisualUpdates path={`${base}/stills${query}`} scope={[creatorId, gameId, ticket, activity]} />
    </div>
  );
}
