import type { GlassTicketTone } from '../../components/glass';

const STATUS: Record<string, { tone: GlassTicketTone; label: string }> = {
  'human-review': { tone: 'you', label: 'Needs you' },
  parked: { tone: 'wait', label: 'Parked' },
  error: { tone: 'fail', label: 'Stopped' },
  'ci-wait': { tone: 'wait', label: 'Waiting for checks' },
  queued: { tone: 'wait', label: 'Queued' },
  todo: { tone: 'wait', label: 'Queued' },
};

/** What an open task's worker is doing, in the same words on every list. */
export const workerStatus = (state?: string) => STATUS[state ?? ''] ?? { tone: 'work' as const, label: 'Working' };
