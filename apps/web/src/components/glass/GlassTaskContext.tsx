import { GlassProgress, GlassStatus } from './Glass';
import type { GlassTicketTone } from './GlassTicket';
import './glass-task-context.css';

/**
 * The top of a task's details, as approved on WorkflowProgress.dc.html (`.task-context`): where the task stands, then
 * one blue bar with its percent. The bar is always there, and says "N/A" when the percent cannot be known (Kevin
 * 2026-12-22).
 */
export function GlassTaskContext({
  status,
  facts,
  percent,
}: {
  status?: { tone: GlassTicketTone; label: string };
  facts: readonly string[];
  /** Null when no source knows it; absent only while it loads. */
  percent?: number | null;
}) {
  return (
    <section className="ogm-glass-pane ogm-strong ogm-task-context" aria-label="Task">
      <div className="ogm-task-context-top">
        {status && <GlassStatus tone={status.tone}>{status.label}</GlassStatus>}
        <span className="ogm-task-context-facts">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </span>
      </div>
      {percent !== undefined && (
        <div className="ogm-task-context-progress">
          <GlassProgress
            value={percent ?? 0}
            label="Task progress"
            aria-valuetext={percent === null ? 'N/A' : undefined}
          />
          <b>{percent === null ? 'N/A' : `${Math.round(percent)}%`}</b>
        </div>
      )}
    </section>
  );
}
