import { qaFirstPlayableGame } from '@ogm/builder';
import { schema, type Db, type Sqlite } from '@ogm/db';
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import type { AppEvents } from '../app/events.js';
import { isStopped } from '../costs/stops.js';
import { getBudgetSettings, type BudgetDefaults } from '../budget/settings.js';
import { markTerminal } from './spend-cap.js';
import { SLOT_STATES, transition } from './state.js';
import { creatorHoldsSlot, runnableQueue } from './creator-slot.js';

const WAITING_REASONS = ['waiting_plan', 'waiting_other_job', 'waiting_slot'] as const;
const isWaitingReason = (json: string | null) => WAITING_REASONS.some((reason) => json === JSON.stringify([reason]));

/** Why a New Game's child is still queued, in words the maker's Builds menu shows (#5137). */
function waits(db: Db, row: typeof schema.jobs.$inferSelect, reason: (typeof WAITING_REASONS)[number]) {
  const reasons = JSON.stringify([reason]);
  if (row.failureReasons !== reasons)
    db.update(schema.jobs).set({ failureReasons: reasons }).where(eq(schema.jobs.id, row.id)).run();
}

export type SchedulerDeps = {
  db: Db;
  sqlite: Sqlite;
  events: AppEvents;
  defaults: BudgetDefaults;
  now?: () => Date;
  log?: (line: Record<string, unknown>) => void;
  /** Host file naming the one QA test game whose first-playable child may run (#3256). */
  qaFirstPlayableFile?: string;
};

type Started = { jobId: string; gameId: string; creatorId: string };
// A planner child that can never start: its plan stopped, or the planner finished without giving it a base (#5137).
type Stranded = { jobId: string; terminal: 'failed' | 'cancelled'; reason: string };

function hasPlannerBase(plan: string): boolean {
  try {
    const base = (JSON.parse(plan) as { _plannerBase?: { branch?: unknown; sha?: unknown } })._plannerBase;
    return (
      typeof base?.branch === 'string' &&
      base.branch.length > 0 &&
      typeof base.sha === 'string' &&
      /^[a-f0-9]{40}$/.test(base.sha)
    );
  } catch {
    return false;
  }
}

export function tick(deps: SchedulerDeps, now = (deps.now ?? (() => new Date()))()): string[] {
  // Queued jobs keep their place and start once an admin turns the agents back on.
  if (isStopped(deps.db, 'agents')) return [];
  const outcome = deps.sqlite
    .transaction((): { accepted: Started[]; stranded: Stranded[] } => {
      const queued = deps.db
        .select()
        .from(schema.jobs)
        .where(
          and(
            runnableQueue(deps.db, qaFirstPlayableGame(deps.qaFirstPlayableFile)),
            or(eq(schema.jobs.start, 'now'), lte(schema.jobs.startAt, now.toISOString())),
          ),
        )
        .orderBy(asc(schema.jobs.createdAt), sql`rowid`)
        .all();
      const accepted: Started[] = [];
      const stranded: Stranded[] = [];
      const settings = getBudgetSettings(deps.db, deps.defaults);

      for (const row of queued) {
        const parentMatch = /^planner:(j_[A-Za-z0-9-]+):[A-Za-z0-9_-]{1,60}$/.exec(row.idempotencyKey ?? '');
        if (parentMatch) {
          const parent = deps.db
            .select({ state: schema.jobs.state })
            .from(schema.jobs)
            .where(eq(schema.jobs.id, parentMatch[1]!))
            .get();
          if (parent?.state === 'failed' || parent?.state === 'cancelled') {
            stranded.push({ jobId: row.id, terminal: 'cancelled', reason: 'planner_stopped' });
            continue;
          }
          if (parent?.state === 'done' && !hasPlannerBase(row.plan)) {
            stranded.push({ jobId: row.id, terminal: 'failed', reason: 'planner_base_missing' });
            continue;
          }
          if (!parent || row.aiurIssueNumber === null || !hasPlannerBase(row.plan)) {
            waits(deps.db, row, 'waiting_plan');
            continue;
          }
        }
        const held = deps.db
          .select({ id: schema.jobs.id })
          .from(schema.jobs)
          .where(
            and(
              eq(schema.jobs.slot, row.slot),
              inArray(schema.jobs.state, SLOT_STATES),
              isNull(schema.jobs.releasedAt),
            ),
          )
          .all().length;
        const busy = creatorHoldsSlot(deps.db, row.creatorId, deps.defaults.creatorJobLimit ?? 1, parentMatch?.[1]);
        if (held >= settings.slots[row.slot] || busy) {
          if (parentMatch) waits(deps.db, row, busy ? 'waiting_other_job' : 'waiting_slot');
          continue;
        }
        const state = transition(row.state, 'admit');
        const changed = deps.db
          .update(schema.jobs)
          .set({
            state,
            updatedAt: now.toISOString(),
            ...(parentMatch && isWaitingReason(row.failureReasons) ? { failureReasons: null } : {}),
          })
          .where(and(eq(schema.jobs.id, row.id), eq(schema.jobs.state, 'queued')))
          .run();
        if (changed.changes === 1) {
          accepted.push({ jobId: row.id, gameId: row.gameId, creatorId: row.creatorId });
        }
      }
      return { accepted, stranded };
    })
    .immediate();

  for (const { jobId, terminal, reason } of outcome.stranded) {
    if (terminal === 'failed')
      deps.db
        .update(schema.jobs)
        .set({ failureReasons: JSON.stringify([reason]) })
        .where(eq(schema.jobs.id, jobId))
        .run();
    markTerminal(deps, jobId, terminal);
    deps.log?.({ event: 'planner_child_stranded', jobId, terminal, reason });
  }
  for (const job of outcome.accepted) {
    deps.events.emit('job.changed', {
      jobId: job.jobId,
      gameId: job.gameId,
      state: 'admitted',
    });
    deps.events.emit('job.started', {
      jobId: job.jobId,
      gameId: job.gameId,
      userIds: [job.creatorId],
    });
  }
  return outcome.accepted.map(({ jobId }) => jobId);
}

export function startScheduler(deps: SchedulerDeps, intervalMs = 60_000): () => void {
  let inFlight = false;
  const run = () => {
    if (inFlight) return;
    inFlight = true;
    try {
      tick(deps);
    } catch (error) {
      deps.log?.({ event: 'job-scheduler-error', stack: (error as Error).stack ?? String(error) });
    } finally {
      inFlight = false;
    }
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
