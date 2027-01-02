import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { MemberJob } from '@ogm/contracts';

import { GlassHandoffCard } from '../../../components/glass';
import { useSession } from '../../../lib/api/session';
import { useOpenWork } from '../../worker-builds/useOpenWork';
import { startedTitle } from '../chat-work';
import type { GameConversationTurn } from '../game-conversation-turns';
import { handOver } from './fly';
import { useHandedTasks, type HandedTask } from './handed-tasks';

type Input = {
  /** Only the editor's own chat hands its tasks to the menu. */
  on: boolean;
  gameId: string;
  viewerId: string;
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
export function useTaskHandoff({ on, gameId, viewerId, turns, work, isRead, onOpenJob }: Input) {
  const [known, setKnown] = useState<ReadonlySet<string>>();
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  /* What this page sent is new, also when the history is read later than that. */
  const sent = useRef(new Set<string>());
  for (const { requestId, delivery } of turns) if (delivery === 'sending') sent.current.add(requestId);
  useEffect(() => {
    if (known || !isRead) return;
    const old = turns.filter(({ jobId, ticket, requestId }) => (jobId || ticket) && !sent.current.has(requestId));
    setKnown(new Set(old.map(({ requestId }) => requestId)));
  }, [known, isRead, turns]);
  const isNew = ({ requestId }: GameConversationTurn) =>
    sent.current.has(requestId) || Boolean(known && !known.has(requestId));

  /* A row under the menu can be older than the chat's state: it opens with what holds when it is pressed. */
  const openJob = useRef(onOpenJob);
  openJob.current = onOpenJob;
  const taskOf = (turn: GameConversationTurn): HandedTask | undefined => {
    const job = turn.jobId ? work.get(turn.jobId) : undefined;
    const title = on ? startedTitle(turn, job) : undefined;
    if (title === undefined) return undefined;
    const { jobId } = turn;
    return {
      ...{ id: turn.requestId, title, detail: job?.stageText || 'Started' },
      lookKey: String(job?.aiurIssueNumber ?? turn.ticket?.number ?? jobId),
      ...(jobId && onOpenJob ? { open: () => openJob.current?.(jobId) } : {}),
    };
  };
  const filed = turns.flatMap(({ requestId, jobId, ticket }) =>
    arrived.has(requestId) && !jobId && ticket?.number ? [String(ticket.number)] : [],
  );
  const closed = useClosedTickets(gameId, viewerId, filed);
  /* In the order they arrived. */
  const inFlight = [...arrived].flatMap((id) => {
    const turn = turns.find(({ requestId }) => requestId === id);
    const isClosed = turn && !turn.jobId && closed.has(String(turn.ticket?.number));
    const task = turn && !isClosed ? taskOf(turn) : undefined;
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
    if (!isNew(turn) || gone.has(turn.requestId)) return null;
    return (
      <HandedCard
        task={task}
        onArrive={() => {
          setArrived((ids) => new Set(ids).add(turn.requestId));
          useHandedTasks.setState(({ arrivals }) => ({ arrivals: arrivals + 1, latest: task.title }));
        }}
        onGone={() => setGone((ids) => new Set(ids).add(turn.requestId))}
      />
    );
  };
}

/** A task filed as a ticket has no job to end: it is out of flight once it has left the game's open work. */
function useClosedTickets(gameId: string, viewerId: string, filed: readonly string[]): ReadonlySet<string> {
  const session = useSession().data?.session?.id;
  const { work, loading, error } = useOpenWork(viewerId, session, filed.length > 0);
  const listed = useRef(new Set<string>());
  const closed = useRef(new Set<string>());
  const open = new Set(work.flatMap((item) => (item.gameId === gameId && item.kind === 'ticket' ? [item.number] : [])));
  for (const number of filed) {
    if (open.has(number)) listed.current.add(number);
    /* Only a whole list tells that one has left it. */
    else if (listed.current.has(number) && !loading && !error) closed.current.add(number);
  }
  return closed.current;
}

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
