import { statusText, type TicketDetailView } from './TicketDetail';
import './workflow-progress.css';

/** A task with no workflow: its title and where it stands, in the request card of WorkflowProgress.dc.html. */
export function TicketTask({ task }: { task: TicketDetailView }) {
  return (
    <div className="workflow-state">
      <section className="ogm-glass-pane pane request" aria-label="Request progress">
        <div className="ask">{task.title}</div>
        <div className="workflow-status">{statusText(task.status)}</div>
      </section>
    </div>
  );
}
