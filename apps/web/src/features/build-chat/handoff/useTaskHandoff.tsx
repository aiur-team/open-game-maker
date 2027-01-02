import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';

import { GlassHandoffCard } from '../../../components/glass';
import { startedTitle } from '../chat-work';
import type { GameConversationTurn } from '../game-conversation-turns';
import { handOver } from './fly';
import { useHandedTasks, type HandedTask } from './handed-tasks';

type Input = {
  /** Only the editor's own chat hands its tasks to the menu. */
  on: boolean;
  gameId: string;
  turns: readonly GameConversationTurn[];
  work: ReadonlyMap<string, MemberJob | null | undefined>;
  /** The chat's history is read, so a task that is not in it yet is a new one. */
  isRead: boolean;
  onOpenJob?(jobId: string): void;
};

/**
 * A request that becomes its own task stands in the chat as a card and then goes into the menu (#5217). Returns what
 * stands at a turn: the card, nothing once it has gone, or `undefined` for a turn without such a task.
 */
export function useTaskHandoff({ on, gameId, turns, work, isRead, onOpenJob }: Input) {
  const [known, setKnown] = useState<ReadonlySet<string>>();
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!known && isRead)
      setKnown(new Set(turns.filter(({ jobId, ticket }) => jobId || ticket).map(({ requestId }) => requestId)));
  }, [known, isRead, turns]);

  const taskOf = (turn: GameConversationTurn): HandedTask | undefined => {
    const job = turn.jobId ? work.get(turn.jobId) : undefined;
    const title = on ? startedTitle(turn, job) : undefined;
    if (title === undefined) return undefined;
    const { jobId } = turn;
    return {
      ...{ id: turn.requestId, title, detail: job?.stageText || 'Started' },
      lookKey: String(job?.aiurIssueNumber ?? turn.ticket?.number ?? jobId),
      ...(jobId && onOpenJob ? { open: () => onOpenJob(jobId) } : {}),
    };
  };
  const inFlight = turns.flatMap((turn) => {
    const task = arrived.has(turn.requestId) && !isSettled(turn) ? taskOf(turn) : undefined;
    return task ? [task] : [];
  });
  const shown = useRef(inFlight);
  shown.current = inFlight;
  const key = JSON.stringify(inFlight.map(({ id, title, detail, lookKey }) => [id, title, detail, lookKey]));
  useEffect(() => {
    if (on) useHandedTasks.setState({ tasks: shown.current });
  }, [on, key]);
  useEffect(() => {
    if (on) return () => useHandedTasks.setState({ tasks: [] });
  }, [on, gameId]);

  return (turn: GameConversationTurn): ReactNode | undefined => {
    const task = taskOf(turn);
    if (!task) return undefined;
    if (!known || known.has(turn.requestId) || gone.has(turn.requestId)) return null;
    return (
      <HandedCard
        task={task}
        onArrive={() => {
          setArrived((ids) => new Set(ids).add(turn.requestId));
          useHandedTasks.setState(({ arrivals }) => ({ arrivals: arrivals + 1 }));
        }}
        onGone={() => setGone((ids) => new Set(ids).add(turn.requestId))}
      />
    );
  };
}

/** A task filed as a ticket has no job to end: it is out of flight once its work was answered. */
const isSettled = ({ jobId, ticket }: GameConversationTurn) =>
  !jobId && Boolean(ticket && ticket.state !== 'working' && ticket.state !== 'review');

function HandedCard({ task, onArrive, onGone }: { task: HandedTask; onArrive(): void; onGone(): void }) {
  const row = useRef<HTMLDivElement>(null);
  const calls = useRef({ onArrive, onGone });
  calls.current = { onArrive, onGone };
  useLayoutEffect(
    () =>
      handOver(row.current!, {
        onArrive: () => calls.current.onArrive(),
        onGone: () => calls.current.onGone(),
      }),
    [],
  );
  return (
    <div ref={row} className="ogm-handoff-card-row build-chat-row">
      <div>
        <GlassHandoffCard {...task} onOpen={task.open} />
      </div>
    </div>
  );
}
