import { useState } from 'react';
import { GlassStatus, GlassTag, GlassWorkCard } from '../../components/glass';
import { workerStatus } from '../../routes/activity/activity-order';
import { workerBucket } from '../../routes/activity/useActivityGames';
import { TicketConversation, type ConversationTarget } from './TicketConversation';
import { useWorkers } from './useWorkers';
import './activity-build-order.css';

export type PlannedTask = { key: string; ticket?: string; title: string; status: string; image?: string; open(): void };
/** The tasks still to come, in the order to show them, and whether all of them are known. */
export type Planned = { tasks: readonly PlannedTask[]; known: boolean };

/** What a game without a build order shows in its place. The page around it says what still loads or has failed. */
export function PlannedTasks({ tasks, known }: Planned) {
  if (tasks.length === 0) return known ? <p>Nothing scheduled.</p> : null;
  return (
    <section className="activity-planned" aria-label="Planned">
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
            onSelect={open}
          />
        ))}
      </div>
    </section>
  );
}

/** The same in the menu's Activity panel. Its own list leaves parked tasks out, so this reads the page's feed. */
export function GamePlannedTasks({ gameId, creatorId }: { gameId: string; creatorId?: string }) {
  const { activity, loading, error } = useWorkers([{ id: gameId }], undefined, creatorId, true);
  const [conversation, setConversation] = useState<ConversationTarget>();
  const tasks = activity
    .filter(({ worker }) => workerBucket(worker) === 'next')
    .map(({ worker: { ticket, title, state } }) => ({
      ...{ key: ticket, ticket, title, status: workerStatus(state) },
      open: () => setConversation({ gameId, ticket, title }),
    }))
    .sort((left, right) => Number(left.ticket) - Number(right.ticket));
  return (
    <>
      {tasks.length === 0 && loading && <p>Loading…</p>}
      {tasks.length === 0 && error && <p role="alert">Build order unavailable.</p>}
      <PlannedTasks tasks={tasks} known={!loading && !error} />
      {conversation && (
        <TicketConversation creatorId={creatorId} ticket={conversation} onClose={() => setConversation(undefined)} />
      )}
    </>
  );
}
