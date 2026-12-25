import { schema } from '@ogm/db';
import { and, eq, inArray } from 'drizzle-orm';

import type { FileResult, IntakeDeps } from './types.js';

export const CREATOR_LANE_LABELS = ['slot:creator', 'priority:1'] as const;

type Stage = {
  deps: IntakeDeps;
  row: typeof schema.jobTickets.$inferSelect;
  repo: string;
  parentNumber: number | undefined;
  label: string;
  statePrefix: string;
  parked: boolean;
  amountMicroUsd: number;
  now: () => Date;
  cancellationRequested: () => boolean;
  ensureGameLabel: (issue: number, labels: string[]) => Promise<void>;
};

/** Checkpoint the child while its parent still owns the plan. Test children stop at a parked issue. */
export async function stagePlannerChild(input: Stage): Promise<FileResult> {
  const { deps, row, repo, parentNumber, label, statePrefix, parked, now } = input;
  const jobId = row.jobId;
  const issue = row.issueNumber;
  const stillStaging = () => {
    const state = deps.db
      .select({ state: schema.jobs.state })
      .from(schema.jobs)
      .where(eq(schema.jobs.id, jobId))
      .get()?.state;
    return (state === 'queued' || (parked && state === 'admitted')) && !input.cancellationRequested();
  };
  if (!parentNumber || !deps.issues.blockBy) throw new Error('planner gate unavailable');
  if (parked && row.todoAt !== null) throw new Error('QA planner child already carries a dispatch checkpoint');
  await deps.issues.blockBy(repo, issue, parentNumber);
  if ((parked ? row.filedAt : row.todoAt) === null) {
    const labels = await deps.issues.labels(repo, issue);
    if (!stillStaging()) return { skipped: 'cancellation_requested' };
    await input.ensureGameLabel(issue, labels);
    for (const creatorLabel of CREATOR_LANE_LABELS) {
      if (!labels.includes(creatorLabel)) await deps.issues.addLabel(repo, issue, creatorLabel);
    }
    if (!stillStaging()) return { skipped: 'cancellation_requested' };
    if (labels.some((current) => current.startsWith(statePrefix) && current !== label))
      throw new Error('planner child state changed before staging');
    if (!labels.includes(label)) await deps.issues.addLabel(repo, issue, label);
    const filedAt = now().toISOString();
    deps.db
      .update(schema.jobTickets)
      .set({ todoAt: parked ? null : filedAt, filedAt })
      .where(and(eq(schema.jobTickets.jobId, jobId), eq(schema.jobTickets.key, row.key)))
      .run();
  }
  deps.db
    .update(schema.jobs)
    .set({
      state: parked ? 'queued' : undefined,
      backend: deps.backend,
      aiurRepo: repo,
      aiurIssueNumber: issue,
      aiurSpendCapMicroUsd: input.amountMicroUsd,
      updatedAt: now().toISOString(),
    })
    .where(and(eq(schema.jobs.id, jobId), inArray(schema.jobs.state, ['queued', 'admitted'])))
    .run();
  return { filed: true, issues: [issue] };
}
