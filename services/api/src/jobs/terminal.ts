import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { isWorkBacked } from './repo.js';
import type { LifecycleDeps } from './spend-cap.js';
import { markTerminal } from './spend-cap.js';

export function markJobTerminal(deps: LifecycleDeps, jobId: string, terminal: 'done' | 'failed' | 'cancelled'): void {
  const job = deps.db
    .select({ state: schema.jobs.state, repo: schema.jobs.aiurRepo, issueNumber: schema.jobs.aiurIssueNumber })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId))
    .get();
  if (!job) return;
  markTerminal(deps, jobId, terminal, {
    // Aiur usage settles a filed job's release later; a work-runner job has none coming, so it settles now.
    deferRelease:
      job.repo !== null &&
      job.issueNumber !== null &&
      job.state !== 'queued' &&
      !isWorkBacked(deps.db, { aiurRepo: job.repo, aiurIssueNumber: job.issueNumber }),
  });
}
