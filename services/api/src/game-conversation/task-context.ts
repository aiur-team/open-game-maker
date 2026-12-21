import { JobPlan } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { listRecent, shownInChat } from '../build-chat/store.js';
import { findJobRow, type JobRow } from '../jobs/repo.js';
import { isTerminal } from '../jobs/state.js';
import type { TaskFacts } from './adapter.js';

function existingBranch(deps: AppDeps, gameId: string, branch: string): string | undefined {
  if (branch === 'main') return branch;
  const row = deps.db
    .select({ name: schema.branches.name })
    .from(schema.branches)
    .where(and(eq(schema.branches.gameId, gameId), eq(schema.branches.id, branch)))
    .get();
  return row ? (row.name === 'main' ? 'main' : branch) : undefined;
}

export function canonicalBranch(deps: AppDeps, gameId: string, branch: string): string {
  const canonical = existingBranch(deps, gameId, branch);
  if (!canonical) throw new HttpError(404, 'branch_not_found');
  return canonical;
}

/** The finished task is selected by its stored job, never by an untrusted ticket title or game ID. */
export function conversationTask(
  deps: AppDeps,
  gameId: string,
  branch: string,
  jobId: string,
): { job: JobRow; branch: string } {
  const job = findJobRow(deps.db, jobId);
  if (job.gameId !== gameId) throw new HttpError(404, 'job_not_found');
  // A deleted version still has a history. Only its exact stored branch can reach it, and it cannot start work.
  const stored = existingBranch(deps, gameId, job.branchId) ?? job.branchId;
  const requested = branch === job.branchId ? stored : existingBranch(deps, gameId, branch);
  if (stored !== requested) throw new HttpError(404, 'job_not_found');
  if (!isTerminal(job.state)) throw new HttpError(409, 'conversation_job_active');
  return { job, branch: stored };
}

const FACT_LIMIT = 2_000;
const RECENT_ROWS = 12;
const ROW_LIMIT = 600;

function failureReasons(job: JobRow): string[] {
  if (!job.failureReasons) return [];
  try {
    const reasons = z.array(z.string()).safeParse(JSON.parse(job.failureReasons));
    return reasons.success ? reasons.data.slice(0, 5).map((reason) => reason.slice(0, ROW_LIMIT)) : [];
  } catch {
    return [];
  }
}

/** Bounded, owner-visible facts for answering questions about the actual task, without loading another task's logs. */
export function taskFacts(deps: AppDeps, job: JobRow): TaskFacts {
  const plan = JobPlan.parse(JSON.parse(job.plan));
  const projection = deps.db
    .select({ stageText: schema.jobProjections.stageText })
    .from(schema.jobProjections)
    .where(eq(schema.jobProjections.jobId, job.id))
    .get();
  return {
    title: plan.title,
    summary: plan.summary.slice(0, FACT_LIMIT),
    state: job.state,
    failureReasons: failureReasons(job),
    ...(projection?.stageText ? { status: projection.stageText.slice(0, ROW_LIMIT) } : {}),
    history: listRecent(deps.sqlite, job.id, RECENT_ROWS).flatMap((row) =>
      row.kind === 'text' && row.actor !== 'system' && row.text && shownInChat(row)
        ? [{ actor: row.actor, text: row.text.slice(0, ROW_LIMIT) }]
        : [],
    ),
  };
}
