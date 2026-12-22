import { GlassStatus, GlassTag, GlassWorkCard } from '../../components/glass';
import './activity-build-order.css';

export type PlannedTask = {
  key: string;
  ticket?: string;
  title: string;
  status: string;
  image?: string;
  open?(): void;
};

/** The tasks still to come, in the order to show them, and whether some may still be missing. */
export type Planned = { tasks: readonly PlannedTask[]; loading: boolean; error: boolean };

/** What a game without a build order shows in its place. */
export function PlannedTasks({
  tasks,
  loading,
  error,
  quiet,
  onOpen,
}: Planned & {
  /** The page around it already says what is loading or failed. */
  quiet: boolean;
  onOpen(ticket: string, title: string): void;
}) {
  if (tasks.length === 0) {
    if (!loading && !error) return <p>Nothing scheduled.</p>;
    if (quiet) return null;
    return loading ? <p>Loading…</p> : <p role="alert">Build order unavailable.</p>;
  }
  return (
    <section className="activity-build-wave" aria-label="Planned">
      <h3 className="activity-caption">
        Planned <GlassTag size="sm">{tasks.length}</GlassTag>
      </h3>
      <div className="activity-build-cards">
        {tasks.map(({ key, ticket, title, status, image, open }) => (
          <GlassWorkCard
            key={key}
            variant="build-order-wave"
            title={title}
            image={image}
            fallbackKey={ticket ?? key}
            status={<GlassStatus tone={status === 'Stopped' ? 'fail' : 'wait'}>{status}</GlassStatus>}
            onSelect={open ?? (ticket ? () => onOpen(ticket, title) : undefined)}
          />
        ))}
      </div>
    </section>
  );
}
