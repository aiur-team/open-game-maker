import { withJobDispatchLock } from '@ogm/builder';
import type { WorkFacts, WorkRunner } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';

import { isWorkBacked } from './repo.js';
import { servedAfterMerge } from './served-proof.js';
import { recordedTicketAggregate, recordTerminalSnapshot } from './ticket-lifecycle.js';

type Terminal = 'done' | 'failed' | 'cancelled';

export type WorkPollerDeps = {
  db: Db;
  runner: Pick<WorkRunner, 'read'>;
  aiurOn: boolean;
  markRunning: (jobId: string) => void;
  markTerminal: (jobId: string, state: Terminal) => void;
  log: (entry: Record<string, unknown>) => void;
};

const LIVE = ['filed', 'running', 'paused_budget'] as const;
const ENDED = ['done', 'failed', 'cancelled'] as const;

/**
 * Moves each filed job along from what the work runner reads back (#3428): a started ticket makes the job running,
 * and once every ticket is closed the job is done (after its merge is published), cancelled or failed. Unchanged
 * issues cost one conditional read. Ended jobs then settle the tickets they left open (#3666).
 */
export async function pollWork(deps: WorkPollerDeps): Promise<void> {
  const jobs = deps.db
    .select({
      id: schema.jobs.id,
      gameId: schema.jobs.gameId,
      state: schema.jobs.state,
      kind: schema.jobs.kind,
      testGame: schema.games.test,
      repo: schema.jobs.aiurRepo,
      issue: schema.jobs.aiurIssueNumber,
    })
    .from(schema.jobs)
    .innerJoin(schema.games, eq(schema.games.id, schema.jobs.gameId))
    .where(and(inArray(schema.jobs.state, [...LIVE]), isNotNull(schema.jobs.aiurIssueNumber)))
    .all();
  for (const job of jobs) {
    // A job aiur dispatched before the switch stays with aiur while aiur is on: its feed, controls and usage settle it.
    // With aiur off nothing else sees its ticket close. Its reservation stays held until aiur reports the cost.
    if (deps.aiurOn && !isWorkBacked(deps.db, { aiurRepo: job.repo, aiurIssueNumber: job.issue })) continue;
    try {
      if (job.kind === 'new_game' && job.testGame) await pollQaPlanner(deps, job.id);
      else await pollJob(deps, job);
    } catch (error) {
      deps.log({ event: 'work_poll_failed', jobId: job.id, error: (error as Error).name });
    }
  }
  await settleEndedJobs(deps);
}

/**
 * An ended job holds its creator's slot while a ticket row has no outcome, because a worker may still be on that ticket
 * (`hasUnfinishedTickets`). Nothing else writes the outcome of a ticket that closed after its job ended, failed, or was
 * aiur's, so record it once GitHub shows the ticket closed. Only the row changes, never the job or its reservation.
 */
async function settleEndedJobs(deps: WorkPollerDeps): Promise<void> {
  const tickets = deps.db
    .select({ jobId: schema.jobs.id, repo: schema.jobTickets.repo, issue: schema.jobTickets.issueNumber })
    .from(schema.jobTickets)
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.jobTickets.jobId))
    .where(
      and(
        inArray(schema.jobs.state, [...ENDED]),
        ne(schema.jobs.kind, 'new_game'),
        isNull(schema.jobTickets.terminalState),
      ),
    )
    .all();
  for (const { jobId, repo, issue } of tickets) {
    try {
      const facts = await deps.runner.read({ repo, issue });
      if (facts.state !== 'closed') continue;
      recordTerminalSnapshot(deps.db, jobId, issue, facts.outcome === 'delivered' ? 'done' : 'cancelled');
      deps.log({ event: 'ended_job_ticket_settled', jobId, issue });
    } catch (error) {
      deps.log({ event: 'work_poll_failed', jobId, error: (error as Error).name });
    }
  }
}

/** The QA request ends with planning; its parent issue is a record and no build publication is expected. */
async function pollQaPlanner(deps: WorkPollerDeps, jobId: string): Promise<void> {
  await withJobDispatchLock(jobId, async () => {
    const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
    if (!job || !['filed', 'running', 'paused_budget'].includes(job.state)) return;
    const planner = deps.db
      .select()
      .from(schema.jobTickets)
      .where(and(eq(schema.jobTickets.jobId, jobId), eq(schema.jobTickets.key, 'new-game-plan')))
      .get();
    if (!planner || planner.issueNumber !== job.aiurIssueNumber) return;
    const facts = await deps.runner.read({ repo: planner.repo, issue: planner.issueNumber });
    if (facts.state === 'in_progress' && job.state === 'filed') deps.markRunning(jobId);
    if (facts.state !== 'closed') return;
    const terminal = facts.outcome === 'delivered' ? 'done' : facts.outcome === 'cancelled' ? 'cancelled' : 'failed';
    if (terminal !== 'failed') recordTerminalSnapshot(deps.db, jobId, planner.issueNumber, terminal);
    deps.markTerminal(jobId, terminal);
  });
}

const plainWords = (text: string) =>
  text
    .replace(/^\s*(?:bug|issue)\s*:\s*/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();

/** The app names a report after its first words, so a ticket still called that has not been given a title yet. */
const isFirstWords = (title: string, report: string) =>
  title.trim() === 'Bug report' || plainWords(report).startsWith(plainWords(title).replace(/…$/u, ''));

/** The worker of a bug report starts by summing it up in its ticket's title; the chat and the task show it too (#4106). */
function takeReportTitle(db: Db, jobId: string, title: string | undefined): void {
  if (!title?.trim()) return;
  const job = db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (!job?.idempotencyKey?.startsWith('edit:bug-')) return;
  const plan = JSON.parse(job.plan) as { title: string; summary: string };
  // Filed before the helper in the chat summed it up: the ticket's older title must not replace that.
  if (isFirstWords(title, plan.summary)) return;
  // The ticket was filed under the plan's own title, cut to 120 characters.
  if (plan.title.trim().slice(0, 120) === title.trim()) return;
  db.update(schema.jobs)
    .set({ plan: JSON.stringify({ ...plan, title: title.trim().slice(0, 120) }) })
    .where(eq(schema.jobs.id, jobId))
    .run();
}

async function pollJob(
  deps: WorkPollerDeps,
  job: { id: string; gameId: string; state: string; repo: string | null; issue: number | null },
): Promise<void> {
  const linked = deps.db
    .select({ repo: schema.jobTickets.repo, issue: schema.jobTickets.issueNumber })
    .from(schema.jobTickets)
    .where(and(eq(schema.jobTickets.jobId, job.id), isNull(schema.jobTickets.terminalState)))
    .all();
  const all = deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, job.id)).all();
  const recorded = all.length;
  const refs = recorded ? linked : [{ repo: job.repo!, issue: job.issue! }];
  const merged: string[] = [];
  let started = job.state !== 'filed';
  let failed = false;
  let legacy: Terminal | undefined;
  for (const ref of refs) {
    const facts: WorkFacts = await deps.runner.read(ref);
    takeReportTitle(deps.db, job.id, facts.title);
    if (facts.state === 'open') continue;
    if (!started && (facts.state === 'in_progress' || facts.outcome === 'delivered')) {
      deps.markRunning(job.id);
      started = true;
    }
    if (facts.state !== 'closed') continue;
    if (facts.pr?.mergedAt) merged.push(facts.pr.mergedAt);
    if (facts.outcome === 'failed') failed = true;
    else if (recorded)
      recordTerminalSnapshot(deps.db, job.id, ref.issue, facts.outcome === 'delivered' ? 'done' : 'cancelled');
    else legacy = facts.outcome === 'delivered' ? 'done' : 'cancelled';
  }
  if (failed) return deps.markTerminal(job.id, 'failed');
  const aggregate = recorded ? recordedTicketAggregate(deps.db, job.id) : legacy;
  if (aggregate === 'cancelled') deps.markTerminal(job.id, aggregate);
  // Done needs delivery proof: the game serves a release published after the merge, not only a merged PR (#3432).
  const every = recorded ? all.map((t) => ({ repo: t.repo, issue: t.issueNumber })) : refs;
  if (aggregate === 'done' && servedAfterMerge(deps.db, job.gameId, every, merged)) deps.markTerminal(job.id, 'done');
}

export function startWorkPoller(deps: WorkPollerDeps, intervalMs = 60_000): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void pollWork(deps).finally(() => {
      running = false;
    });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
