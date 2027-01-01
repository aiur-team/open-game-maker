import type { Job } from '@ogm/contracts';

export function budgetPauseLabel({ state, pausedReason }: Pick<Job, 'state' | 'pausedReason'>): string | undefined {
  if (state !== 'paused_budget') return undefined;
  if (pausedReason === 'budget_exhausted') return 'Paused: budget used up';
  if (pausedReason === 'over_reservation') return 'Paused: over reservation';
  if (pausedReason === 'admin') return 'Paused by an admin';
  return undefined;
}

// Why a build waits or ended, in the maker's words (#5137). Reasons the server writes on a job.
const REASON_WORDS: Record<string, string> = {
  waiting_plan: 'Waiting for the plan to finish',
  waiting_other_job: 'Waiting for your other build to finish',
  waiting_slot: 'Waiting for a free build slot',
  planner_base_missing: "Couldn't start: the plan left this part without a starting point",
  planner_stopped: 'Stopped because the plan stopped',
  planner_gate_failed: "Couldn't start: it could not be released to the builders. Try again.",
  preflight_game_not_ready: "Couldn't start: the game isn't set up yet",
  preflight_invalid_plan: "Couldn't start: the plan couldn't be read",
  preflight_studio_not_ready: 'Waiting for a builder to be free',
};

/**
 * The words for why this build waits or failed, or undefined when it is working or done. A New Game whose parts all
 * failed says so, since its own row would otherwise read as ready.
 */
export function jobWhy(
  job: Pick<Job, 'id' | 'kind' | 'state' | 'failureReasons'>,
  jobs: readonly Pick<Job, 'state' | 'idempotencyKey'>[] = [],
): string | undefined {
  if (job.kind === 'new_game' && job.state === 'done') {
    const parts = jobs.filter(({ idempotencyKey }) => idempotencyKey?.startsWith(`planner:${job.id}:`));
    const ended = parts.every(({ state }) => state === 'failed' || state === 'cancelled');
    return parts.length && ended ? 'None of its parts could be built. Try it again.' : undefined;
  }
  if (!['queued', 'admitted', 'failed', 'cancelled'].includes(job.state)) return undefined;
  const words = job.failureReasons?.map((reason) => REASON_WORDS[reason]).find(Boolean);
  return words ?? (job.state === 'failed' ? 'Something went wrong. Try it again.' : undefined);
}
