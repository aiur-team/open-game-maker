import { JobPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { listCommandsForGame, type ChatRow } from '../build-chat/store.js';

// Keep idle review scans proportional to Commands, not to the number of completed jobs in a game's history.
export function localCommandJobs(deps: AppDeps, gameId: string) {
  const jobs = deps.db
    .select({ id: schema.jobs.id, aiurIssueNumber: schema.jobs.aiurIssueNumber, plan: schema.jobs.plan })
    .from(schema.jobs)
    .where(eq(schema.jobs.gameId, gameId))
    .all();
  const rowsByJob = new Map<string, ChatRow[]>();
  for (const row of listCommandsForGame(deps.sqlite, gameId)) {
    const rows = rowsByJob.get(row.jobId) ?? [];
    rows.push(row);
    rowsByJob.set(row.jobId, rows);
  }
  return jobs.map((job) => ({
    ...job,
    plan: JobPlan.parse(JSON.parse(job.plan)),
    commands: rowsByJob.get(job.id) ?? [],
  }));
}
