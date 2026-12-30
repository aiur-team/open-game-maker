import type { WorkRef } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { isWorkBacked } from '../jobs/repo.js';
import { markPaused, markRunning, type LifecycleDeps } from '../jobs/spend-cap.js';
import { isStopped } from './stops.js';

type Deps = Pick<AppDeps, 'db' | 'log' | 'registry' | 'aiurClientForGame'>;
type Job = typeof schema.jobs.$inferSelect;
const { costPausedJobs, jobs, jobTickets } = schema;

const GO_ON =
  'An admin turned the agents back on. Your worker was stopped in the middle of this ticket: go on from there.';

function openTickets({ db }: Deps, job: Job): WorkRef[] {
  const rows = db
    .select({ repo: jobTickets.repo, issue: jobTickets.issueNumber })
    .from(jobTickets)
    .where(and(eq(jobTickets.jobId, job.id), isNull(jobTickets.terminalState)))
    .all();
  if (rows.length) return rows;
  return job.aiurRepo && job.aiurIssueNumber !== null ? [{ repo: job.aiurRepo, issue: job.aiurIssueNumber }] : [];
}

/** What runs the job's tickets: the work runner, or its game's aiur daemon for a job from before that. */
async function handsOf(deps: Deps, job: Job) {
  if (isWorkBacked(deps.db, job)) {
    const runner = deps.registry.workRunner;
    // Without it nothing is known about the workers: throw, so the next pass asks again.
    if (!runner?.pause) throw new Error('work_runner_unavailable');
    return { runner, daemon: null };
  }
  const daemon = daemonRowForGame(deps.db, job.gameId) ? await deps.aiurClientForGame(job.gameId) : null;
  return { runner: null, daemon };
}

/** Stops the job's workers and notes whose worker was at work: only those start again. */
async function stopWorkers(deps: Deps, job: Job): Promise<WorkRef[]> {
  const stopped: WorkRef[] = [];
  const { runner, daemon } = await handsOf(deps, job);
  for (const ref of openTickets(deps, job)) {
    if (runner) {
      if (await runner.pause!(ref)) stopped.push(ref);
    } else if (daemon) {
      await daemon.pause(String(ref.issue));
      stopped.push(ref);
    }
  }
  return stopped;
}

async function startWorkers(deps: Deps, job: Job, workers: WorkRef[], pausedAt: string): Promise<void> {
  if (!workers.length) return;
  const { runner, daemon } = await handsOf(deps, job);
  for (const ref of workers) {
    if (!runner) await daemon?.resume(String(ref.issue));
    // A message starts a ticket's worker again with its work so far, and the key sends it once per pause.
    else if ((await runner.read(ref)).state !== 'closed')
      await runner.message(ref, GO_ON, `cost-resume-${job.id}-${Date.parse(pausedAt)}`);
  }
}

/**
 * Brings running builds in line with "Stop agents": each shows "Paused by an admin" with its worker stopped and its work
 * kept, and goes on when the agents are back. Runs every minute, so a failure or a restart in the middle is made good.
 */
export async function syncPausedJobs(deps: Deps, lifecycle: LifecycleDeps, now: Date): Promise<void> {
  const { db, log } = deps;
  const stopped = isStopped(db, 'agents');
  if (stopped) {
    for (const { id } of db.select({ id: jobs.id }).from(jobs).where(eq(jobs.state, 'running')).all()) {
      // One that something started again in between is stopped again.
      db.insert(costPausedJobs)
        .values({ jobId: id, pausedAt: now.toISOString() })
        .onConflictDoUpdate({ target: costPausedJobs.jobId, set: { workers: null } })
        .run();
      markPaused(lifecycle, id, 'admin');
    }
  }
  for (const row of db.select().from(costPausedJobs).all()) {
    const mine = eq(costPausedJobs.jobId, row.jobId);
    const job = db.select().from(jobs).where(eq(jobs.id, row.jobId)).get();
    try {
      if (job?.state !== 'paused_budget') {
        // Cancelled or finished meanwhile: nothing goes on.
        if (!stopped) db.delete(costPausedJobs).where(mine).run();
      } else if (stopped) {
        if (row.workers !== null) continue;
        const workers = JSON.stringify(await stopWorkers(deps, job));
        db.update(costPausedJobs).set({ workers }).where(mine).run();
      } else {
        await startWorkers(deps, job, JSON.parse(row.workers ?? '[]') as WorkRef[], row.pausedAt);
        if (job.pausedReason === 'admin') markRunning(lifecycle, job.id);
        db.delete(costPausedJobs).where(mine).run();
      }
    } catch (error) {
      log({ event: 'cost_stop_job_failed', jobId: row.jobId, stopped, error: (error as Error).name });
    }
  }
}
