import { statusText, type TicketDetailView } from './TicketDetail';
import './workflow-progress.css';

/**
 * What a ticket with no workflow asks for and where it stands (#3661), in the Ticket tab's own panes: the request card
 * and flat wells of WorkflowProgress.dc.html. A request typed in chat is its own title, scope and acceptance, so a line
 * already shown above is not repeated.
 */
export function TicketTask({ task, request }: { task: TicketDetailView; request?: string }) {
  const ask = request || task.title;
  const shown = new Set([ask]);
  const fresh = (lines: string[] = []) => lines.filter((line) => !shown.has(line) && shown.add(line));
  const sections = [
    ['Scope', fresh(task.plan?.included)],
    ['Not included', fresh(task.plan?.excluded)],
    ['Done when', fresh(task.plan?.acceptance)],
  ] as const;
  return (
    <div className="workflow-state">
      <section className="ogm-glass-pane pane request" aria-label="Request progress">
        <div className="ask">{ask}</div>
        <div className="workflow-status">{statusText(task.status)}</div>
      </section>
      {sections.map(
        ([title, lines]) =>
          lines.length > 0 && (
            <section key={title} aria-label={title}>
              <h3 className="section-title">{title}</h3>
              <ul className="well plan-lines">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}
