import type { Job } from '@ogm/contracts';

export function budgetPauseLabel({ state, pausedReason }: Pick<Job, 'state' | 'pausedReason'>): string | undefined {
  if (state !== 'paused_budget') return undefined;
  if (pausedReason === 'budget_exhausted') return 'Paused: budget used up';
  if (pausedReason === 'over_reservation') return 'Paused: over reservation';
  if (pausedReason === 'admin') return 'Paused by an admin';
  return undefined;
}
