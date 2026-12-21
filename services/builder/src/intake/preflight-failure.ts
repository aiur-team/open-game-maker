import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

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
  const result = deps.db.transaction(
    (tx): FileResult => {
      const current = tx.select({ state: schema.jobs.state }).from(schema.jobs).where(eq(schema.jobs.id, job.id)).get();
      if (current?.state !== 'admitted') return { skipped: `state:${current?.state ?? 'missing'}` };
      const ticket = tx
        .select({ key: schema.jobTickets.key })
        .from(schema.jobTickets)
        .where(eq(schema.jobTickets.jobId, job.id))
        .get();
      if (ticket) return { deferred: 'aiur' };
      tx.update(schema.jobs)
        .set({ failureReasons: JSON.stringify([publicReason(reasons)]) })
        .where(eq(schema.jobs.id, job.id))
        .run();
      deps.failJob(job.id);
      return { failed: 'preflight', reasons };
    },
    { behavior: 'immediate' },
  );
  if ((job.idempotencyKey ?? '').startsWith('planner:')) return { deferred: 'aiur' };
  if ('skipped' in result) return result;
  await deps.alert?.({ code: 'preflight_failed', jobId: job.id, reasons });
  return result;
}
