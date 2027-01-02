import type { GlassTicketTone } from '../../components/glass';
import { timeAgo } from '../../lib/time-ago';
import type { WorkerBuild } from './worker-build';

const STATUS: Record<string, { tone: GlassTicketTone; label: string }> = {
  'human-review': { tone: 'you', label: 'Needs you' },
  parked: { tone: 'wait', label: 'Parked' },
  error: { tone: 'fail', label: 'Stopped' },
  'ci-wait': { tone: 'wait', label: 'Waiting for checks' },
  queued: { tone: 'wait', label: 'Queued' },
  open: { tone: 'wait', label: 'Not started' },
  draft: { tone: 'wait', label: 'Draft' },
  testing: { tone: 'work', label: 'Testing' },
  red: { tone: 'fail', label: 'Checks failed' },
  conflicting: { tone: 'fail', label: 'Conflicts' },
  green: { tone: 'work', label: 'Checks passed' },
  merged: { tone: 'work', label: 'Merged' },
  todo: { tone: 'wait', label: 'Queued' },
};

/** What an open task's worker is doing, in the same words on every list. */
export const workerStatus = (state?: string) => STATUS[state ?? ''] ?? { tone: 'work' as const, label: 'Working' };

/** The same with the time of its last sign of life, while the worker has told no step lately (#5195). */
export function workerLine({ state, activeAt }: Pick<WorkerBuild, 'state' | 'activeAt'>): string {
  const { label } = workerStatus(state);
  return activeAt ? `${label}, last active ${timeAgo(activeAt, 'short')}` : label;
}
