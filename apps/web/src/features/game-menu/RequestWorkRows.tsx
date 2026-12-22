import { useState, type Ref } from 'react';
import {
  GlassStatus,
  GlassTaskRows,
  GlassTaskSection,
  GlassWorkCard,
  placeholderLooks,
  type PlaceholderLook,
} from '../../components/glass';
import { useNearViewport } from '../../lib/useNearViewport';
import { TicketConversation, type ConversationTarget } from '../worker-builds/TicketConversation';
import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { PastTicket } from '../worker-builds/usePastTickets';
import type { TaskScope, TaskContext } from './taskScopes';
import type { ReviewCard } from './model';
import { reviewAge } from './review-age';
import { taskCardGame, taskCardTicket } from './taskScopes';
import type { TaskImage } from './taskImages';
import { useTaskImages } from './useTaskImages';

type Task = { key: string; gameId: string; ticket: string; title: string };
type PastTask = Task & { outcome: string; note?: string };

function workerTask({ ticket: key, title }: WorkerBuild): Task {
  const split = key.lastIndexOf(':');
  return { key, gameId: key.slice(0, split), ticket: key.slice(split + 1), title };
}

function taskTarget({ gameId, ticket, title }: Task): ConversationTarget {
  return gameId.startsWith('core')
    ? { source: 'core', ...(gameId === 'core:pc' ? { daemon: 'pc' as const } : {}), ticket, title }
    : { gameId, ticket, title };
}

/** The tasks being worked on, with the finished ones behind "Past Tasks" (Kevin 2026-12-22). */
export function RequestWorkRows({
  workers,
  pastTasks,
  cards,
  scope,
  context,
  gameTitles,
  gameCovers,
  taskImages,
  creatorId,
}: {
  workers: readonly WorkerBuild[];
  pastTasks: readonly PastTicket[];
  cards: readonly ReviewCard[];
  scope: TaskScope;
  context?: TaskContext;
  gameTitles: ReadonlyMap<string, string | undefined>;
  gameCovers: ReadonlyMap<string, string | null | undefined>;
  taskImages: ReadonlyMap<string, TaskImage>;
  creatorId?: string;
}) {
  const [conversation, setConversation] = useState<ConversationTarget>();
  const shown = workers
    .map((worker) => ({ worker, task: workerTask(worker) }))
    .filter(
      ({ task }) =>
        scope === 'all' || (task.gameId === context?.gameId && (scope === 'game' || task.ticket === context.ticket)),
    )
    .map((item) => ({
      ...item,
      requests: cards.filter(
        (card) => taskCardGame(card) === item.task.gameId && taskCardTicket(card) === item.task.ticket,
      ),
    }));
  // A finished task that still waits on an answer stays with the active ones.
  const finished = ({ worker, requests }: (typeof shown)[number]) => worker.percent === 100 && !requests.length;
  const active = scope === 'chat' ? shown : shown.filter((item) => !finished(item));
  const known = new Set(shown.map(({ task }) => task.key));
  const past: PastTask[] =
    scope === 'chat'
      ? []
      : [
          ...shown.filter(finished).map(({ worker, task }) => ({ ...task, outcome: 'Completed', note: worker.last })),
          ...pastTasks
            .map((ticket) => ({
              ...ticket,
              key: `${ticket.gameId}:${ticket.ticket}`,
              note: reviewAge(ticket.closedAt),
            }))
            .filter(({ key }) => !known.has(key)),
        ];
  const detail = (task: Task, note?: string) => (scope === 'all' ? gameTitles.get(task.gameId) : note);
  const images = active.map(({ task, requests }) => {
    const image = taskImages.get(task.key);
    return (
      (image && !image.clip ? image.url : undefined) ??
      requests.find((card) => card.image && card.imageKind !== 'clip')?.image ??
      gameCovers.get(task.gameId)
    );
  });
  const looks = placeholderLooks(active.map(({ task }, index) => (images[index] ? undefined : task.ticket)));
  const pastLooks = placeholderLooks(past.map((task) => (gameCovers.get(task.gameId) ? undefined : task.ticket)));
  const rows = active.map(({ worker, task, requests }, index) => ({
    key: task.key,
    node: (
      <TaskRow
        task={task}
        image={images[index]}
        look={looks[index]}
        percent={worker.percent}
        state={worker.percent === 100 ? 'Done' : 'Working'}
        detail={detail(task, worker.last)}
        waiting={scope === 'all' ? 0 : requests.length}
        onOpen={setConversation}
      />
    ),
  }));
  return (
    <>
      {scope === 'chat' ? (
        <GlassTaskRows rows={rows} />
      ) : rows.length || past.length ? (
        <GlassTaskSection
          label={scope === 'all' ? 'Working' : 'Tasks'}
          count={rows.length}
          past={{
            label: 'Past Tasks',
            count: past.length,
            rows: past.map((task, index) => ({
              key: task.key,
              node: (
                <PastTaskRow
                  task={task}
                  cover={gameCovers.get(task.gameId)}
                  look={pastLooks[index]}
                  detail={detail(task, task.note)}
                  creatorId={creatorId}
                  onOpen={setConversation}
                />
              ),
            })),
          }}
        >
          <GlassTaskRows rows={rows} />
        </GlassTaskSection>
      ) : null}
      {conversation && (
        <TicketConversation ticket={conversation} creatorId={creatorId} onClose={() => setConversation(undefined)} />
      )}
    </>
  );
}

function TaskRow({
  task,
  image,
  look,
  percent,
  state,
  detail,
  waiting = 0,
  rowRef,
  onOpen,
}: {
  task: Task;
  image?: string | null;
  look?: PlaceholderLook;
  percent?: number | null;
  /** Done, Working, or how it closed. */
  state: string;
  detail?: string;
  waiting?: number;
  rowRef?: Ref<HTMLSpanElement>;
  onOpen(target: ConversationTarget): void;
}) {
  const tone = state === 'Done' ? 'done' : state === 'Working' ? 'work' : 'wait';
  return (
    <GlassWorkCard
      variant="activity"
      className="review-task"
      title={task.title}
      image={image}
      fallbackKey={task.ticket}
      fallbackLook={look}
      progress={percent}
      progressTone={percent === 100 ? 'done' : 'work'}
      status={
        <GlassStatus ref={rowRef} tone={tone}>
          {state}
        </GlassStatus>
      }
      detail={detail}
      titleBadge={waiting > 0 ? <span className="cnt ask">{waiting}</span> : undefined}
      onSelect={() => onOpen(taskTarget(task))}
    />
  );
}

/** A game can have hundreds of finished tasks, so each asks for its picture once it is near the screen. */
function PastTaskRow({
  task,
  cover,
  look,
  detail,
  creatorId,
  onOpen,
}: {
  task: PastTask;
  cover?: string | null;
  look?: PlaceholderLook;
  detail?: string;
  creatorId?: string;
  onOpen(target: ConversationTarget): void;
}) {
  const { ref, visible } = useNearViewport<HTMLSpanElement>();
  // Core work keeps no pictures of its own.
  const wanted = visible && !task.gameId.startsWith('core') ? [task] : [];
  const image = useTaskImages(wanted, creatorId, true).get(task.key);
  const done = task.outcome === 'Completed';
  return (
    <TaskRow
      rowRef={ref}
      task={task}
      image={(image && !image.clip ? image.url : undefined) ?? cover}
      look={look}
      percent={done ? 100 : undefined}
      state={done ? 'Done' : task.outcome}
      detail={detail}
      onOpen={onOpen}
    />
  );
}
