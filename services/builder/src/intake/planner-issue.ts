import { createHash } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

export const PLANNER_TICKET_KEY = 'new-game-plan';

/** Render only public identifiers; the worker must obtain private context through the internal API. */
export function plannerIssue(input: {
  jobId: string;
  parentNumber: number;
  gameSlug: string;
  ticketLimit: number;
  parkChildren?: boolean;
}): {
  title: string;
  body: string;
  sig: string;
  labels: string[];
} {
  if (!Number.isSafeInteger(input.ticketLimit) || input.ticketLimit < 1) {
    throw new RangeError('planner ticket limit must be a positive integer');
  }
  const unsigned = [
    `Plan the New Game request in #${input.parentNumber} using gm-new-game in automated tester planning mode.`,
    `Private context reference: ${input.jobId}`,
    `Game: ${input.gameSlug}`,
    `Maximum child tickets for this game: ${input.ticketLimit}`,
    ...(input.parkChildren
      ? [
          'QA plan-only run. Submit the planned children through the relay; they will be parked. Use the existing request parent as the plan record and do not create an extra epic, dispatch or build children. Add all filed child issue numbers under ## Build Order on the existing parent, verify every parked label, then close this planner ticket as completed. Preserve the private-context marker and use only privacy-safe summaries. Leave the pushed checkpoint for QA cleanup without opening a PR.',
        ]
      : []),
    'Retrieve the private context through the authorised internal API; do not copy it into public issues.',
    '## Creator decisions\nnone',
  ].join('\n\n');
  const sig = createHash('sha256').update(unsigned).digest('hex');
  return {
    title: `Plan ${input.gameSlug}`,
    body: `${unsigned}\n\n<!-- gm-job:${input.jobId} gm-ticket:${PLANNER_TICKET_KEY} gm-sig:${sig} -->`,
    sig,
    labels: [`feature:gm-${input.jobId}`, `game:${input.gameSlug}`, 'role:game-design', 'model:high', 'priority:1'],
  };
}

/** Pin the configured bound before filing so retries keep the same limit. */
export function pinPlannerTicketLimit(
  db: Db,
  job: Pick<typeof schema.jobs.$inferSelect, 'id' | 'plan'>,
  fallback: number,
): number {
  const storedPlan = JSON.parse(job.plan) as Record<string, unknown>;
  const storedLimit = storedPlan._plannerTicketLimit;
  const ticketLimit =
    typeof storedLimit === 'number' && Number.isSafeInteger(storedLimit) && storedLimit > 0 ? storedLimit : fallback;
  if (storedLimit !== ticketLimit) {
    db.update(schema.jobs)
      .set({ plan: JSON.stringify({ ...storedPlan, _plannerTicketLimit: ticketLimit }) })
      .where(eq(schema.jobs.id, job.id))
      .run();
  }
  return ticketLimit;
}
