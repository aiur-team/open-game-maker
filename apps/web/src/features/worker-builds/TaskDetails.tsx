import type { ReactNode } from 'react';
import type { BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import {
  GlassButton,
  GlassStatus,
  GlassTaskContext,
  GlassTaskRows,
  GlassTaskSection,
  GlassWorkCard,
  placeholderLooks,
  type GlassTicketTone,
} from '../../components/glass';
import { TicketModel } from '../energy/TicketModel';
import { useTaskImages } from '../game-menu/useTaskImages';
import { buildStatus } from './ActivityBuildOrder';
import type { ConversationTarget } from './review-conversation-target';
import { isFinished, taskFacts, taskNeighbours, taskPercent, taskStatus } from './task-overview';
import type { TicketDetailView } from './TicketDetail';
import { useReviewLayout } from './TicketReviewLayout';
import { TicketScenes } from './TicketScenes';
import { TicketWorkflow } from './TicketWorkflow';
import { useTaskWaits } from './ranked-order';
import { useTaskOrder } from './useBuildOrder';
import { useTaskStills, useTaskWorkflow, type useTaskDetail, type TaskRead } from './useTaskReads';
import { useWorkers } from './useWorkers';
import { VisualUpdates } from './VisualUpdates';
import './task-details.css';

/**
 * Everything about a task but its messages, in the one order every place shows: where it stands, the requests that wait
 * on the creator, what blocks it, its workflow and history, and what it unblocks (Kevin 2026-12-22).
 */
export function TaskDetails({
  task,
  creatorId,
  read,
  detail,
  refused,
  onOpen,
  children,
}: {
  task: { gameId: string; ticket: string; title: string };
  creatorId?: string;
  read: TaskRead;
  detail: ReturnType<typeof useTaskDetail>;
  /** The task's thread, which holds its requests, could not be read. */
  refused: boolean;
  onOpen(target: ConversationTarget): void;
  /** The task's own actions and links, last. */
  children?: ReactNode;
}) {
  const layout = useReviewLayout();
  const { gameId, ticket } = task;
  const workflow = useTaskWorkflow(read);
  const stills = useTaskStills(read);
  const { order, item } = useTaskOrder(gameId, ticket, creatorId);
  const waits = useTaskWaits(gameId, ticket, creatorId);
  const workers = useWorkers([{ id: gameId }], gameId, creatorId, read.activity);
  const worker = workers.activity.find((entry) => entry.worker.ticket === ticket)?.worker;
  const { data, failed, retry } = detail;
  const { waitsOn, unblocks } = taskNeighbours(order, item, data && isFinished(data));
  const reads = workers.error ? 'failed' : workers.loading ? 'loading' : undefined;
  const facts = {
    detail: data,
    worker,
    item,
    stages: workflow.stages,
    timeline: workflow.timeline,
    etaSeconds: workflow.etaSeconds,
    reads,
  } as const;
  const related = { gameId, creatorId, onOpen };
  return (
    <div className="task-details task-screen">
      {failed && !data ? (
        <div role="alert">
          <p>Could not load this task.</p>
          <GlassButton size="sm" aria-label="Retry task" onClick={retry}>
            Retry
          </GlassButton>
        </div>
      ) : (
        <GlassTaskContext
          status={data && taskStatus(data.status)}
          facts={data ? contextFacts(data, taskFacts(facts)) : ['Loading task…']}
          percent={data && taskPercent(facts)}
        />
      )}
      {refused && <p role="alert">Could not load requests.</p>}
      <div ref={layout?.setList} className="task-details-requests" />
      {waits.length > 0 ? (
        <ul className="task-waits" aria-label="Waits on">
          {waits.map(({ text, full = text, on }) => (
            <li key={on ?? text}>{full}</li>
          ))}
        </ul>
      ) : (
        <RelatedTasks label="Waits on" tasks={waitsOn} {...related} />
      )}
      <TicketWorkflow {...workflow} latest={data && latest(data)}>
        {creatorId && <VisualUpdates {...stills} media={data?.media} />}
      </TicketWorkflow>
      <RelatedTasks label="Unblocks" tasks={unblocks} {...related} />
      {data && <TicketScenes gameId={gameId} ticket={ticket} />}
      {creatorId && <TicketModel gameId={gameId} ticket={ticket} title={data?.title ?? task.title} read={read} />}
      {children}
    </div>
  );
}

const contextFacts = (detail: TicketDetailView, facts: string[]) =>
  !isFinished(detail) && detail.pr?.ci === 'failed' ? [...facts, 'Checks failed'] : facts;

/** What the agent is doing now, else how its last run ended. */
function latest({ running, activity, summary, timeline }: TicketDetailView) {
  if (running && activity) return { text: activity };
  const at = timeline.at(-1)?.at;
  return summary && at ? { text: summary, at } : undefined;
}

function RelatedTasks({
  label,
  tasks,
  gameId,
  creatorId,
  onOpen,
}: {
  label: string;
  tasks: BuildOrderTicket[];
  gameId: string;
  creatorId?: string;
  onOpen(target: ConversationTarget): void;
}) {
  const images = useTaskImages(
    tasks.flatMap(({ number }) => (number == null ? [] : [{ gameId, ticket: String(number) }])),
    creatorId,
    true,
  );
  if (!tasks.length) return null;
  const rows = tasks.map(({ number, ...task }) => {
    const ticket = number == null ? undefined : String(number);
    const image = images.get(`${gameId}:${ticket}`);
    return { ...task, ticket, image: image?.clip ? undefined : image?.url };
  });
  const looks = placeholderLooks(rows.map(({ id, ticket, image }) => (image ? undefined : (ticket ?? id))));
  return (
    <GlassTaskSection label={label}>
      <GlassTaskRows
        rows={rows.map(({ id, ticket, title, status, image }, index) => {
          const state: { tone: GlassTicketTone; label: string } = buildStatus(status);
          return {
            key: id,
            node: (
              <GlassWorkCard
                variant="activity"
                className="review-task"
                title={title}
                image={image}
                fallbackKey={ticket ?? id}
                fallbackLook={looks[index]}
                status={<GlassStatus tone={state.tone}>{state.label}</GlassStatus>}
                onSelect={ticket ? () => onOpen({ gameId, ticket, title }) : undefined}
              />
            ),
          };
        })}
      />
    </GlassTaskSection>
  );
}
