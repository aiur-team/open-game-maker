import type { ReactNode } from 'react';
import { GlassButton, GlassTaskSection } from '../../components/glass';
import type { useTaskWorkflow } from './useTaskReads';
import { hasWorkflow, WorkflowProgress } from './WorkflowProgress';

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
const eventLabel = ({ kind, label }: { kind: string; label: string | null }) =>
  label ?? EVENT[kind] ?? kind.replaceAll('_', ' ');

/* The board's 48px column shows the time. An event from another day shows its day, so a long task reads in order. */
const eventTime = (at: string) => {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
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

/** The task's workflow stages when it has any, then what happened to it, newest first, with its pictures. */
export function TicketWorkflow({
  stages,
  timeline,
  failed,
  retry,
  latest,
  children,
}: ReturnType<typeof useTaskWorkflow> & {
  /** What the agent does now, or without its time how its last run ended: the board's newest line. */
  latest?: { text: string; at?: string };
  children?: ReactNode;
}) {
  return (
    <div className="ticket-workflow">
      {hasWorkflow(stages) && <WorkflowProgress stages={stages!} />}
      {failed.workflow && (
        <div className="ogm-glass-pane pane state-message" role="alert">
          <p>Could not load workflow progress.</p>
          <GlassButton size="sm" className="btn sm" aria-label="Retry workflow" onClick={retry.workflow}>
            Retry
          </GlassButton>
        </div>
      )}
      {/* WorkflowProgress.dc.html line 121: the `.well.timeline` of `.event` rows. */}
      {(timeline?.length !== 0 || failed.timeline || latest) && (
        <GlassTaskSection label="Task timeline">
          {!timeline && !failed.timeline && <p role="status">Loading timeline…</p>}
          {failed.timeline && (
            <div role="alert">
              <p>Could not load the task timeline.</p>
              <GlassButton size="sm" aria-label="Retry timeline" onClick={retry.timeline}>
                Retry
              </GlassButton>
            </div>
          )}
          {(timeline?.length || latest) && (
            <ol className="well timeline">
              {latest && (
                <li className="event latest">
                  <time dateTime={latest.at}>{latest.at ? eventTime(latest.at) : 'Now'}</time>
                  <span>{latest.text}</span>
                </li>
              )}
              {[...(timeline ?? [])].reverse().map((entry, index) => (
                <li key={`${entry.at}:${index}`} className="event">
                  <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>
                    {eventTime(entry.at)}
                  </time>
                  <TimelineLabel text={eventLabel(entry)} />
                  {entry.quote && <blockquote>{entry.quote}</blockquote>}
                </li>
              ))}
            </ol>
          )}
        </GlassTaskSection>
      )}
      {children}
    </div>
  );
}
