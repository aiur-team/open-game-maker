import { GlassProgress, GlassStatus } from './Glass';
import type { GlassTicketTone } from './GlassTicket';
import './glass-task-context.css';

/**
 * The top of a task's details: where it stands, one bar with its percent, and the last thing that happened. The bar is
 * always there, and says "N/A" when the percent cannot be known (Kevin 2026-12-22).
 */
export function GlassTaskContext({
  status,
  facts,
  percent,
  note,
  age,
}: {
  status?: { tone: GlassTicketTone; label: string };
  facts: readonly string[];
  /** Null when no source knows it; absent only while it loads. */
  percent?: number | null;
  note?: string;
  age?: string;
}) {
  const tone = status?.tone === 'done' || status?.tone === 'you' ? status.tone : 'work';
  return (
    <section className="ogm-task-context" aria-label="Task">
      <div className="ogm-task-context-facts">
        {status && <GlassStatus tone={status.tone}>{status.label}</GlassStatus>}
        {facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </div>
      {percent !== undefined && (
        <div className="ogm-task-context-progress">
          <GlassProgress
            value={percent ?? 0}
            label="Task progress"
            tone={tone}
            aria-valuetext={percent === null ? 'N/A' : undefined}
          />
          <b data-tone={tone}>{percent === null ? 'N/A' : `${Math.round(percent)}%`}</b>
        </div>
      )}
      {(note || age) && (
        <p className="ogm-task-context-note">
          {note && <span>{note}</span>}
          {age && <span>{age}</span>}
        </p>
      )}
    </section>
  );
}
