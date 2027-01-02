import type { GlassTicketTone } from '../../components/glass';
import { timeAgo } from '../../lib/time-ago';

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

/** The last sign of life of a worker that has told no step lately (#5195). */
const lastActive = (at?: string) => (at ? `Active ${timeAgo(at, 'short')}` : undefined);

/** What a worker's entry on Activity says of it. */
export const workerWords = ({ state, activeAt }: { state?: string; activeAt?: string }) => ({
  status: workerStatus(state).label,
  active: lastActive(activeAt),
});
