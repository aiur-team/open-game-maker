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

/** What a game without a published build order shows in its place: the tasks still to come, in the order given. */
export function PlannedTasks({
  tasks,
  onOpen,
}: {
  tasks: readonly PlannedTask[];
  onOpen(ticket: string, title: string): void;
}) {
  if (tasks.length === 0) return <p>Nothing scheduled.</p>;
  return (
    <section className="activity-build-wave" aria-label="Planned, in build order">
      <h3 className="activity-caption">
        Planned, in build order <GlassTag size="sm">{tasks.length}</GlassTag>
      </h3>
      <div className="activity-build-cards">
        {tasks.map(({ key, ticket, title, status, image, open }) => (
          <GlassWorkCard
            key={key}
            variant="build-order-wave"
            title={title}
            image={image}
            fallbackKey={ticket ?? key}
            status={<GlassStatus tone="wait">{status}</GlassStatus>}
            onSelect={open ?? (ticket ? () => onOpen(ticket, title) : undefined)}
          />
        ))}
      </div>
    </section>
  );
}
