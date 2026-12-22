import type { BuildOrderDocument, BuildOrderTicket } from '../../../vendor/aiur-build-order/src/index.js';
import type { GlassTicketTone } from '../../components/glass';
import type { WorkerBuild } from './BuildTracker';
import type { TicketDetailView } from './TicketDetail';
import { hasWorkflow, workflowPercent, type WorkflowStage } from './WorkflowProgress';

/** What the task's feeds say about it. Each is absent until its own read succeeds. */
export type TaskFacts = {
  detail?: Pick<TicketDetailView, 'status' | 'phase' | 'running'>;
  worker?: Pick<WorkerBuild, 'percent' | 'startedAt' | 'elapsedSeconds'>;
  item?: Pick<BuildOrderTicket, 'wave' | 'estimate_hours' | 'progress_percent'>;
  stages?: readonly WorkflowStage[];
  etaSeconds?: number | null;
  /** Whether the reads that could know the percent are still on their way, or gave no answer. */
  reads?: 'loading' | 'failed';
};

const STATUS: Record<string, { tone: GlassTicketTone; label: string }> = {
  queued: { tone: 'wait', label: 'Queued' },
  working: { tone: 'work', label: 'Working' },
  ci_wait: { tone: 'wait', label: 'Waiting for checks' },
  waiting_on_creator: { tone: 'you', label: 'Needs review' },
  human_review: { tone: 'wait', label: 'In review' },
  rework: { tone: 'work', label: 'Reworking' },
  blocked: { tone: 'fail', label: 'Blocked' },
  error: { tone: 'fail', label: 'Stopped' },
  done: { tone: 'done', label: 'Done' },
  unknown: { tone: 'wait', label: 'Status unknown' },
};
export const words = (value: string) => value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase());
export const taskStatus = (status: string) => STATUS[status] ?? { tone: 'wait' as const, label: words(status) };

/** "35 min", "2 h 10 min" or "1 d 3 h". */
export function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`;
}

/** The runner's remaining time (#2954) while the work itself goes on: not in a review, nor once every stage is done. */
function timeLeft({ detail, stages = [], etaSeconds }: TaskFacts) {
  if (detail?.status === 'done' || etaSeconds == null || !Number.isFinite(etaSeconds) || etaSeconds < 0)
    return undefined;
  const counted = stages.filter(({ status }) => status !== 'skipped');
  const waiting = counted.some(({ kind, status }) => kind === 'gate' && status === 'waiting');
  if (waiting || counted.every(({ status }) => status === 'completed')) return undefined;
  return `About ${duration(Math.ceil(etaSeconds / 60) * 60)} left`;
}

/**
 * The short facts beside a task's state. A workflow draws its own stages, so its phase is not repeated here, and the
 * plan's estimate gives way to the time the runner says is left.
 */
export function taskFacts({ detail, worker, item, stages, etaSeconds }: TaskFacts, now = Date.now()) {
  const started = Date.parse(worker?.startedAt ?? '');
  const elapsed = worker?.elapsedSeconds ?? (Number.isFinite(started) ? (now - started) / 1000 : undefined);
  return [
    !hasWorkflow(stages) && detail?.phase ? words(detail.phase) : '',
    detail?.running && elapsed !== undefined && elapsed >= 0 ? `Running ${duration(elapsed)}` : '',
    item?.wave == null ? '' : `Wave ${item.wave}`,
    timeLeft({ detail, stages, etaSeconds }) ?? (item?.estimate_hours == null ? '' : `~${item.estimate_hours} h`),
  ].filter(Boolean);
}

/**
 * One percent for the task, the one its list row shows: what the agent reported, then the plan's, else 0. Without a row
 * its finished stages count too. Null, which shows as "N/A", only after an error (Kevin 2026-12-22).
 */
export function taskPercent({ detail, worker, item, stages, reads }: TaskFacts) {
  if (detail?.status === 'done') return 100;
  if (worker) return worker.percent ?? item?.progress_percent ?? 0;
  if (reads === 'loading') return undefined;
  if (stages?.some(({ status }) => status !== 'skipped')) return workflowPercent(stages);
  return item?.progress_percent ?? (reads === 'failed' || detail?.status === 'unknown' ? null : 0);
}

const FINISHED = new Set(['done', 'closed']);

/** The task's neighbours in the build order. It waits only on unfinished work, and on nothing once it is done. */
export function taskNeighbours(
  order: BuildOrderDocument | undefined,
  item: BuildOrderTicket | undefined,
  done = item !== undefined && FINISHED.has(item.status),
) {
  const edges = item && order ? order.edges.filter(({ kind }) => kind === 'depends_on') : [];
  const tasks = (ids: string[]) => [...new Set(ids)].flatMap((id) => order?.byId.get(id) ?? []);
  return {
    waitsOn: done
      ? []
      : tasks(edges.filter(({ from, state }) => from === item?.id && state !== 'cleared').map(({ to }) => to)).filter(
          ({ status }) => !FINISHED.has(status),
        ),
    unblocks: tasks(edges.filter(({ to }) => to === item?.id).map(({ from }) => from)),
  };
}
