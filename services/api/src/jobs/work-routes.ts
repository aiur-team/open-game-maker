import { Hono } from 'hono';

import { HALF_STOPPED, PARENT_TICKET_KEY, ticketHome, withJobDispatchLock } from '@ogm/builder';
import { JOB_STAGE_WORDS, JobPlan, type Job, type WorkRef, type WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { budgetAudience, jobView } from '../budget/audience.js';
import { loadAuthorized } from './authorize.js';
import { active, messageBody } from './controls.js';
import { findJobRow, type JobRow } from './repo.js';
import { markTerminal } from './spend-cap.js';
import { isTerminal } from './state.js';
import { cancelBeforeFiling } from './unfiled-cancellation.js';

const CANCEL_REASON = 'The creator stopped this request from the app.';

// The job's live tickets: every recorded ticket not yet closed, or the single filed issue of an older job.
function liveTickets(deps: AppDeps, row: JobRow): WorkRef[] {
  const recorded = deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, row.id)).all();
  if (!recorded.length) return [{ repo: row.aiurRepo!, issue: row.aiurIssueNumber! }];
  return recorded.filter((t) => t.terminalState === null).map((t) => ({ repo: t.repo, issue: t.issueNumber }));
}

/**
 * An admitted job outside the filing lock: its filing broke half way, or has not begun. Intake says so on the job only
 * at the end, so the tickets are the recorded ones plus any GitHub made without our hearing of it, found by its marker.
 */
async function halfFiledTickets(deps: AppDeps, row: JobRow): Promise<WorkRef[]> {
  const recorded = deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, row.id)).all();
  const refs = recorded.filter((t) => t.terminalState === null).map((t) => ({ repo: t.repo, issue: t.issueNumber }));
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, row.gameId)).get()!;
  const { repo } = ticketHome(game, `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`);
  const issues = deps.registry.issueStateWriter;
  if (!repo || !issues?.findByMarkers) return refs;
  // A step that points at a ticket of the game filed none, and stopping the plan leaves that ticket alone.
  const { tickets } = JobPlan.parse(JSON.parse(row.plan));
  const planned = tickets.filter(({ issue }) => issue === undefined).map(({ key }) => key);
  const keys =
    row.worker === 'external'
      ? [PARENT_TICKET_KEY, ...planned]
      : row.kind !== 'new_game'
        ? planned
        : [PARENT_TICKET_KEY, 'new-game-plan'];
  for (const key of keys) {
    if (recorded.some((t) => t.key === key)) continue;
    const found = await issues.findByMarkers(repo, row.id, key);
    if (found) refs.push({ repo, issue: found.number });
  }
  return refs;
}

/** All of it was merged, so there is nothing left to stop. */
async function isMerged(deps: AppDeps, runner: WorkRunner, row: JobRow): Promise<boolean> {
  const recorded = deps.db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, row.id)).all();
  const rest = recorded.length ? liveTickets(deps, row) : [{ repo: row.aiurRepo!, issue: row.aiurIssueNumber! }];
  if (recorded.some(({ terminalState }) => terminalState !== null && terminalState !== 'done')) return false;
  const facts = await Promise.all(rest.map((ref) => runner.read(ref).catch(() => undefined)));
  /* Its ticket closes a moment after the merge. */
  return facts.every(
    (fact) => (fact?.state !== 'closed' || fact.outcome === 'delivered') && (fact?.landed || fact?.pr?.merged),
  );
}

const filedAndLive = (row: JobRow) =>
  row.backend === 'github' && ['filed', 'running', 'paused_budget'].includes(row.state);

const lifecycle = (deps: AppDeps) => ({
  db: deps.db,
  sqlite: deps.sqlite,
  events: deps.events,
  defaults: {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
    resetZone: deps.config.resetZoneDefault,
  },
});

function unconfirmed(deps: AppDeps, jobId: string, error: unknown): never {
  deps.log({ event: 'admin-alert', code: 'cancel_unconfirmed', jobId, error: (error as Error).name });
  throw new HttpError(503, 'cancel_unconfirmed');
}

/**
 * Stops a job that is filed, or whose filing broke half way: closes its live tickets, then ends the job. Nothing for a
 * job still in the queue: one that is being filed is waited for, or its ticket would stay open with nobody to close it.
 */
function cancelWork(deps: AppDeps, runner: WorkRunner, jobId: string): Promise<Job | undefined> {
  return withJobDispatchLock(jobId, async () => {
    const current = findJobRow(deps.db, jobId);
    const halfFiled =
      current.state === 'admitted' && (current.aiurIssueNumber === null || current.backend === 'github');
    if (!halfFiled) {
      if (['queued', 'admitted'].includes(current.state) || current.backend !== 'github') return undefined;
      if (!filedAndLive(current)) throw new HttpError(409, 'job_not_active');
    }
    const tickets = halfFiled
      ? await halfFiledTickets(deps, current).catch((error: unknown) => unconfirmed(deps, jobId, error))
      : liveTickets(deps, current);
    let closedFirst = false;
    /* First, because its PRs close before its ticket does, and a promotion that runs then asks for no repair. */
    const noteAsked = (cancelRequestedAt: string | null) => {
      if (halfFiled) return;
      const live = and(eq(schema.jobTickets.jobId, jobId), isNull(schema.jobTickets.terminalState));
      deps.db.update(schema.jobTickets).set({ cancelRequestedAt }).where(live).run();
    };
    noteAsked(new Date().toISOString());
    for (const ref of tickets) {
      let applied: boolean;
      try {
        ({ applied } = await runner.cancel(ref, CANCEL_REASON, `cancel-${jobId}`));
      } catch (error) {
        if ((error as Error).name !== HALF_STOPPED) noteAsked(null);
        unconfirmed(deps, jobId, error);
      }
      // A ticket that closed on its own (merged, say) keeps its real outcome; the poller records it.
      if (!applied) {
        closedFirst = true;
        continue;
      }
      deps.db
        .update(schema.jobTickets)
        .set({ terminalState: 'cancelled' })
        .where(
          and(
            eq(schema.jobTickets.jobId, jobId),
            eq(schema.jobTickets.issueNumber, ref.issue),
            isNull(schema.jobTickets.terminalState),
          ),
        )
        .run();
    }
    noteAsked(null);
    // The poller never reads a half-filed job, so this is the only end it can get.
    // The poller notes a merged ticket before the game serves it, and the job runs on until then.
    if (!halfFiled && (closedFirst || !tickets.length))
      if (await isMerged(deps, runner, current)) throw new HttpError(409, 'job_merged');
      else if (closedFirst) throw new HttpError(409, 'job_not_active');
    // No aiur usage will settle a deferred release, so the reservation is released now.
    return markTerminal(lifecycle(deps), jobId, 'cancelled');
  });
}

/**
 * What "stop" in a job's own chat does (#3257): stops a filed job, or drops one that is not filed yet. Undefined when
 * the chat cannot stop it, such as a New Game build parked behind another ticket.
 */
export function stopFor(deps: AppDeps, row: JobRow): (() => Promise<Job>) | undefined {
  const runner = deps.registry.workRunner;
  // One of a plan's tickets may already be open on GitHub without its job saying so; only the cancel route closes that.
  const unfiled =
    row.aiurIssueNumber === null &&
    ['queued', 'admitted'].includes(row.state) &&
    !row.idempotencyKey?.startsWith('planner:');
  if (!unfiled && !(runner && filedAndLive(row))) return undefined;
  // `row` may be filed by the time the filing lock is free, so what to do is decided there.
  return async () =>
    (runner && (await cancelWork(deps, runner, row.id))) ??
    withJobDispatchLock(row.id, async () =>
      cancelBeforeFiling(deps, row.id, ({ id }) => markTerminal(lifecycle(deps), id, 'cancelled')),
    );
}

/**
 * Cancel and message a filed job through the work runner (#3428) instead of its aiur daemon. Mounted ahead of the
 * aiur controls; anything else (no runner, a job aiur dispatched, not yet filed or already finished) falls through.
 */
export function createWorkRoutes(): Hono<ApiBindings> {
  return new Hono<ApiBindings>()
    .post('/:id/cancel', async (c, next) => {
      const deps = c.get('deps');
      const runner = deps.registry.workRunner;
      if (!runner) return next();
      const { row } = loadAuthorized(c, 'job.cancel');
      const job = isTerminal(row.state) ? undefined : await cancelWork(deps, runner, row.id);
      if (!job) return next();
      return c.json(jobView(budgetAudience(c), { ...job, stage: 'cancelled', stageText: JOB_STAGE_WORDS.cancelled }));
    })
    .post('/:id/message', async (c, next) => {
      const deps = c.get('deps');
      const runner = deps.registry.workRunner;
      if (!runner) return next();
      const { row } = loadAuthorized(c, 'job.edit');
      if (row.backend !== 'github') return next();
      active(row);
      const body = await parseBody(c, messageBody);
      const ref = { repo: row.aiurRepo!, issue: row.aiurIssueNumber! };
      // One message at a time per job, so a double-sent key finds the first one's receipt instead of posting twice.
      await withJobDispatchLock(row.id, () =>
        runner.message(ref, body.text, body.messageId).catch((error: unknown) => {
          deps.log({ event: 'work_message_failed', jobId: row.id, error: (error as Error).name });
          throw new HttpError(503, 'daemon_unavailable');
        }),
      );
      return c.json({ request_id: body.messageId }, 202);
    });
}
