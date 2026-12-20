import { useState } from 'react';
import { GlassStatus, GlassWorkCard } from '../../components/glass';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { TaskScope, TaskContext } from './taskScopes';
import type { ReviewCard } from './model';
import { taskCardGame, taskCardTicket } from './taskScopes';

export function RequestWorkRows({
  workers,
  cards,
  scope,
  context,
  gameTitles,
  gameCovers,
  creatorId,
}: {
  workers: readonly WorkerBuild[];
  cards: readonly ReviewCard[];
  scope: TaskScope;
  context?: TaskContext;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers: ReadonlyMap<string, string | null | undefined>;
  creatorId?: string;
}) {
  const [conversation, setConversation] = useState<ConversationTarget>();
  const shown = workers.filter((worker) => {
    const source = worker.ticket.slice(0, worker.ticket.lastIndexOf(':'));
    const ticket = worker.ticket.slice(worker.ticket.lastIndexOf(':') + 1);
    return scope === 'all' || (source === context?.gameId && (scope === 'game' || ticket === context.ticket));
  });
  const rows = (items: WorkerBuild[]) =>
    items.map((worker) => {
      const source = worker.ticket.slice(0, worker.ticket.lastIndexOf(':'));
      const ticket = worker.ticket.slice(worker.ticket.lastIndexOf(':') + 1);
      const waiting = cards.filter((card) => taskCardGame(card) === source && taskCardTicket(card) === ticket).length;
      const target: ConversationTarget = source.startsWith('core')
        ? { source: 'core', ...(source === 'core:pc' ? { daemon: 'pc' as const } : {}), ticket, title: worker.title }
        : { gameId: source, ticket, title: worker.title };
      return (
        <GlassWorkCard
          key={worker.ticket}
          variant="activity"
          title={worker.title}
          image={gameCovers.get(source)}
          progress={worker.percent}
          progressTone={worker.percent === 100 ? 'done' : 'work'}
          status={
            <GlassStatus tone={worker.percent === 100 ? 'done' : 'work'}>
              {worker.percent === 100 ? 'Done' : 'Working'}
            </GlassStatus>
          }
          detail={scope === 'all' ? gameTitles.get(source) : worker.last}
          metrics={scope !== 'all' && waiting > 0 ? <GlassStatus tone="you">{waiting}</GlassStatus> : undefined}
          onSelect={() => setConversation(target)}
        />
      );
    });
  return (
    <>
      {scope === 'all' ? (
        ['Working', 'Done'].map((title) => {
          const items = shown.filter((worker) => (worker.percent === 100) === (title === 'Done'));
          return items.length ? (
            <section key={title} className="task-section" aria-label={title}>
              <h2 className="cap">
                {title} <span className="cnt">{items.length}</span>
              </h2>
              {rows(items)}
            </section>
          ) : null;
        })
      ) : shown.length ? (
        <section className="task-section" aria-label="Tasks">
          {scope === 'game' && (
            <h2 className="cap">
              Tasks <span className="cnt">{shown.length}</span>
            </h2>
          )}
          {rows(shown)}
        </section>
      ) : null}
      {conversation && (
        <TicketConversation ticket={conversation} creatorId={creatorId} onClose={() => setConversation(undefined)} />
      )}
    </>
  );
}
