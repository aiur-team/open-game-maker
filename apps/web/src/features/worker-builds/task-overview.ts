import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import type { GlassTicketTone } from '../../components/glass';
import type { WorkerBuild } from './BuildTracker';
import type { TicketDetailView } from './TicketDetail';
import { currentStep, workflowPercent, type WorkflowStage } from './WorkflowProgress';

/** What the task's feeds say about it. Each is absent until its own read succeeds. */
export type TaskFacts = {
  detail?: Pick<TicketDetailView, 'status' | 'phase' | 'running'>;
  /** What happened to the task, oldest first. */
  timeline?: readonly { at: string }[];
  worker?: Pick<WorkerBuild, 'percent' | 'startedAt' | 'elapsedSeconds'>;
  item?: Pick<BuildOrderTicket, 'progress_percent'>;
  stages?: readonly WorkflowStage[];
  etaSeconds?: number | null;
  /** Whether the reads that could know the percent are still on their way, or gave no answer. */
  reads?: 'loading' | 'failed';
};

const STATUS: Record<string, { tone: GlassTicketTone; label: string }> = {
  queued: { tone: 'wait', label: 'Queued' },
  working: { tone: 'work', label: 'Working' },
  ci_wait: { tone: 'wait', label: 'Waiting for checks' },
  waiting_on_creator: { tone: 'you', label: 'In review' },
  human_review: { tone: 'wait', label: 'In review' },
  rework: { tone: 'work', label: 'Reworking' },
  blocked: { tone: 'fail', label: 'Blocked' },
  error: { tone: 'fail', label: 'Stopped' },
  done: { tone: 'done', label: 'Done' },
  unknown: { tone: 'wait', label: 'Status unknown' },
};
const words = (value: string) => value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
export const taskStatus = (status: string) => STATUS[status] ?? { tone: 'wait' as const, label: words(status) };

const FINISHED = new Set(['done', 'closed']);
/** Nothing works on it any more: done, or closed without a merge that proves it. */
export const isFinished = (task: { status: string } | undefined) => FINISHED.has(task?.status ?? '');

/** "35 min", "2 h 10 min" or "1 d 3 h". */
export function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`;
}

/** The runner's remaining time (#2954) while the work itself goes on: not in a review, nor once every stage is done. */
export function timeLeft({ detail, stages = [], etaSeconds }: TaskFacts) {
  if (isFinished(detail) || etaSeconds == null || !Number.isFinite(etaSeconds) || etaSeconds < 0) return undefined;
  const counted = stages.filter(({ status }) => status !== 'skipped');
  const waiting = counted.some(({ kind, status }) => kind === 'gate' && status === 'waiting');
  if (waiting || counted.every(({ status }) => status === 'completed')) return undefined;
  return `About ${duration(Math.ceil(etaSeconds / 60) * 60)}`;
}

/** A task in review still runs: only its agent waits. */
const REVIEW = new Set(['waiting_on_creator', 'human_review']);

/** How long the task has run, or took from its first event to its last. */
function timeSpent({ detail, worker, timeline = [] }: TaskFacts, now: number) {
  const between = (from?: string, to = now) => (to - Date.parse(from ?? '')) / 1000;
  const done = isFinished(detail);
  if (!done && !detail?.running && !REVIEW.has(detail?.status ?? '')) return undefined;
  const seconds = done
    ? between(timeline[0]?.at, Date.parse(timeline.at(-1)?.at ?? ''))
    : (worker?.elapsedSeconds ?? between(worker?.startedAt));
  return seconds > 0 ? `${done ? 'Took' : 'Running'} ${duration(seconds)}` : undefined;
}

/** The facts beside a task's state, those of the approved card: its step, how long it has run and the time left. */
export function taskFacts({ detail, worker, timeline, stages, etaSeconds }: TaskFacts, now = Date.now()) {
  const done = isFinished(detail);
  const left = timeLeft({ detail, stages, etaSeconds });
  return [
    done ? currentStep(stages?.filter(({ status }) => status === 'completed')) : currentStep(stages, detail?.phase),
    timeSpent({ detail, worker, timeline }, now),
    left && `${left} left`,
  ].filter((fact): fact is string => Boolean(fact));
}

/**
 * One percent for the task, the one its list row shows: what the agent reported, then the plan's, else 0. Without a row
 * its finished stages count too. Null, which shows as "N/A", only after an error (Kevin 2026-12-22) or for a task that
 * was closed without proof of its work.
 */
export function taskPercent({ detail, worker, item, stages, reads }: TaskFacts) {
  if (detail?.status === 'done') return 100;
  if (detail?.status === 'closed') return null;
  if (worker) return worker.percent ?? item?.progress_percent ?? 0;
  if (reads === 'loading') return undefined;
  if (stages?.some(({ status }) => status !== 'skipped')) return workflowPercent(stages);
  return item?.progress_percent ?? (reads === 'failed' || detail?.status === 'unknown' ? null : 0);
}

/** The task's neighbours in the build order. It waits only on unfinished work, and on nothing once it is done. */
export function taskNeighbours(
  order: BuildOrderDocument | undefined,
  item: BuildOrderTicket | undefined,
  done = isFinished(item),
) {
  const edges = item && order ? order.edges.filter(({ kind }) => kind === 'depends_on') : [];
  const tasks = (ids: string[]) => [...new Set(ids)].flatMap((id) => order?.byId.get(id) ?? []);
  return {
    waitsOn: done
      ? []
      : tasks(edges.filter(({ from, state }) => from === item?.id && state !== 'cleared').map(({ to }) => to)).filter(
          (task) => !isFinished(task),
        ),
    unblocks: tasks(edges.filter(({ to }) => to === item?.id).map(({ from }) => from)),
  };
}
