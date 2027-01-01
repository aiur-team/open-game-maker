import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { FileResult, IntakeDeps } from './types.js';

// The detailed diagnostic is for the operator. The job's public reason must not contain paths or configuration.
function publicReason(reasons: string[]): string {
  if (reasons.includes('game repository is not provisioned') || reasons.includes('game slug is missing'))
    return 'preflight_game_not_ready';
  if (reasons.some((reason) => reason.startsWith('plan ticket ') || reason.startsWith('unknown plan ticket ')))
    return 'preflight_invalid_plan';
  return 'preflight_studio_not_ready';
}

export async function recordPreflightFailure(
  deps: IntakeDeps,
  job: typeof schema.jobs.$inferSelect,
  reasons: string[],
): Promise<FileResult> {
  let alerted = false;
  const result = deps.db.transaction(
    (tx): FileResult => {
      const current = tx
        .select({ state: schema.jobs.state, failureReasons: schema.jobs.failureReasons })
        .from(schema.jobs)
        .where(eq(schema.jobs.id, job.id))
        .get();
      if (current?.state !== 'admitted') return { skipped: `state:${current?.state ?? 'missing'}` };
      const ticket = tx
        .select({ key: schema.jobTickets.key })
        .from(schema.jobTickets)
        .where(eq(schema.jobTickets.jobId, job.id))
        .get();
      if (ticket) return { deferred: 'aiur' };
      const reason = publicReason(reasons);
      // Nothing is wrong with the request itself: it stays admitted, and intake's sweep files it once a worker can.
      const waits = job.kind === 'feature' && reason === 'preflight_studio_not_ready';
      const failureReasons = JSON.stringify([reason]);
      if (waits && current.failureReasons === failureReasons) return { deferred: 'capacity' };
      tx.update(schema.jobs).set({ failureReasons }).where(eq(schema.jobs.id, job.id)).run();
      if (waits) {
        alerted = true;
        return { deferred: 'capacity' };
      }
      deps.failJob(job.id);
      return { failed: 'preflight', reasons };
    },
    { behavior: 'immediate' },
  );
  if ((job.idempotencyKey ?? '').startsWith('planner:')) return { deferred: 'aiur' };
  if ('skipped' in result || ('deferred' in result && !alerted)) return result;
  await deps.alert?.({ code: 'preflight_failed', jobId: job.id, reasons });
  return result;
}

// A planner child whose gate will not lift fails after this long admitted, so the maker sees it (#5137).
const GATE_GIVE_UP_MS = 15 * 60_000;

/** Tries again later, or, once it has been admitted too long, fails the job with a reason the maker sees. */
export function gateNotLifted(
  deps: IntakeDeps,
  job: typeof schema.jobs.$inferSelect,
  now: Date,
  reason: string,
): FileResult {
  if (now.getTime() - Date.parse(job.updatedAt) < GATE_GIVE_UP_MS) return { deferred: 'github' };
  deps.db
    .update(schema.jobs)
    .set({ failureReasons: JSON.stringify(['planner_gate_failed']) })
    .where(and(eq(schema.jobs.id, job.id), eq(schema.jobs.state, 'admitted')))
    .run();
  deps.failJob(job.id);
  return { failed: 'github', reasons: [reason] };
}
