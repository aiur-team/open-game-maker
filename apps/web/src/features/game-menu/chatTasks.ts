import type { MemberJob } from '@ogm/contracts/browser';
import { budgetPauseLabel, jobWhy } from '../build-chat/job-status';
import { isTerminal } from '../build-chat/jobs';
import type { PastTicket } from '../worker-builds/usePastTickets';
import type { WorkerBuild } from '../worker-builds/worker-build';
import { buildPercent } from './taskMenuSummary';

/** What a chat's turns say about the tasks they started. */
export type ChatTurn = {
  id: string;
  jobId: string | null;
  ticket?: { state: string; number: number | null } | null;
  proposal?: { plan: { title: string } } | null;
};
type Tasks = { workers: WorkerBuild[]; past: PastTicket[] };
type Input = {
  gameId: string;
  turns: readonly ChatTurn[];
  /** The turns' jobs, by their id. One that could not be read is missing or null. */
  jobs: ReadonlyMap<string, MemberJob | null | undefined>;
  workers: readonly WorkerBuild[];
  past: readonly PastTicket[];
};

/** The ticket a row works on. A pull request works on the one it opens. */
const ticketOf = ({ ticket, listed }: WorkerBuild) =>
  listed?.kind === 'pull' ? listed.opens?.ticket : ticket.slice(ticket.lastIndexOf(':') + 1);

/** A task that has no row of its own yet, because it waits for its ticket or for the next read of the list. */
const jobTask = (job: MemberJob): WorkerBuild => ({
  ticket: `${job.gameId}:${job.aiurIssueNumber ?? job.id}`,
  title: job.plan.title,
  percent: buildPercent(job),
  etaSeconds: null,
  state: job.state === 'queued' || job.state === 'admitted' ? 'queued' : undefined,
  last: budgetPauseLabel(job) ?? jobWhy(job) ?? job.stageText ?? undefined,
});

/** The same for a request that is being filed as a ticket of its own, without a job. Filed, the list has it. */
const filedTask = (gameId: string, { id, ticket, proposal }: ChatTurn): WorkerBuild[] =>
  proposal && ticket?.state === 'filing'
    ? [
        {
          ...{ ticket: `${gameId}:${id}`, title: proposal.plan.title, state: 'queued' },
          ...{ percent: null, etaSeconds: null },
        },
      ]
    : [];

/** One game's tasks in two groups: those this chat started, and the rest. Another game's tasks are in neither. */
export function chatTasks({ gameId, turns, jobs, workers, past }: Input): { fromChat: Tasks; rest: Tasks } {
  const own = turns.flatMap(({ jobId }) => (jobId ? [jobs.get(jobId)] : [])).filter((job) => job?.gameId === gameId);
  const tickets = new Set(
    [...own.map((job) => job?.aiurIssueNumber), ...turns.map(({ ticket }) => ticket?.number)].flatMap((number) =>
      number == null ? [] : [String(number)],
    ),
  );
  const jobIds = new Set(turns.map(({ jobId }) => jobId));
  const here = workers.filter(({ ticket }) => ticket.slice(0, ticket.lastIndexOf(':')) === gameId);
  const closed = past.filter((ticket) => ticket.gameId === gameId);
  const started = (worker: WorkerBuild) => tickets.has(ticketOf(worker) ?? '');
  const finished = (ticket: PastTicket) =>
    tickets.has(ticket.ticket) || Boolean(ticket.jobId && jobIds.has(ticket.jobId));
  const listed = new Set(here.filter(({ listed }) => listed?.kind !== 'pull').map(({ ticket }) => ticket));
  for (const { ticket } of closed) listed.add(`${gameId}:${ticket}`);
  const waiting = new Map(
    [
      ...turns.flatMap((turn) => (turn.jobId ? [] : filedTask(gameId, turn))),
      ...own.flatMap((job) => (job && !isTerminal(job.state) ? [jobTask(job)] : [])),
    ].map((task) => [task.ticket, task] as const),
  );
  return {
    fromChat: {
      workers: [...here.filter(started), ...[...waiting.values()].filter(({ ticket }) => !listed.has(ticket))],
      past: closed.filter(finished),
    },
    rest: {
      workers: here.filter((worker) => !started(worker)),
      past: closed.filter((ticket) => !finished(ticket)),
    },
  };
}
