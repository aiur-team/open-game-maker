import { GlassProgress, GlassStatus } from './Glass';
import type { GlassTicketTone } from './GlassTicket';
import './glass-task-context.css';

/** The top of a task's details: where it stands, one bar with its percent, and the last thing that happened. */
export function GlassTaskContext({
  status,
  facts,
  percent,
  note,
  age,
}: {
  status?: { tone: GlassTicketTone; label: string };
  facts: readonly string[];
  percent?: number;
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
          <GlassProgress value={percent} label="Task progress" tone={tone} />
          <b data-tone={tone}>{Math.round(percent)}%</b>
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
