import { schema, type Db } from '@ogm/db';
import { and, eq, exists, inArray, isNull, ne, not, or, sql } from 'drizzle-orm';

import { SLOT_STATES } from './state.js';

/**
 * Test-game planner children are filed for QA evidence but never admitted to the build queue, except the
 * first-playable child of the one QA game the server names (OGM_QA_FIRST_PLAYABLE_GAME, #3256).
 */
function qaPlannerChild(db: Db, qaFirstPlayableGame?: string) {
  return exists(
    db
      .select({ id: schema.games.id })
      .from(schema.games)
      .where(
        and(
          eq(schema.games.id, schema.jobs.gameId),
          eq(schema.games.test, true),
          sql`substr(${schema.jobs.idempotencyKey}, 1, 8) = 'planner:'`,
          qaFirstPlayableGame
            ? sql`not (${schema.games.id} = ${qaFirstPlayableGame} and coalesce(json_extract(${schema.jobs.plan}, '$._firstPlayable'), 0) = 1)`
            : undefined,
        ),
      ),
  );
}

export function runnableQueue(db: Db, qaFirstPlayableGame?: string) {
  return and(eq(schema.jobs.state, 'queued'), not(qaPlannerChild(db, qaFirstPlayableGame)));
}

// A budget release does not prove every ticket in a job has stopped.
export function hasUnfinishedTickets(db: Db) {
  // New Game parent issues are handed to the Executor and do not run a worker.
  // Nobody here works on the tickets of an outside agent's plan.
  return and(
    ne(schema.jobs.kind, 'new_game'),
    eq(schema.jobs.worker, 'studio'),
    exists(
      db
        .select({ key: schema.jobTickets.key })
        .from(schema.jobTickets)
        .where(and(eq(schema.jobTickets.jobId, schema.jobs.id), isNull(schema.jobTickets.terminalState))),
    ),
  );
}

export function jobHasOutstandingWork(db: Db) {
  return and(
    or(ne(schema.jobs.state, 'queued'), not(qaPlannerChild(db))),
    or(and(inArray(schema.jobs.state, SLOT_STATES), isNull(schema.jobs.releasedAt)), hasUnfinishedTickets(db)),
  );
}

// Called inside the admission transaction, so concurrent requests cannot both claim a creator's slot.
export function creatorHoldsSlot(db: Db, creatorId: string, limit: number, excludeJobId?: string): boolean {
  if (limit === 0) return false;
  const creatorJobs = excludeJobId
    ? and(eq(schema.jobs.creatorId, creatorId), ne(schema.jobs.id, excludeJobId), jobHasOutstandingWork(db))
    : and(eq(schema.jobs.creatorId, creatorId), jobHasOutstandingWork(db));
  return (
    db
      .select({ count: sql<number>`count(*)` })
      .from(schema.jobs)
      .where(creatorJobs)
      .get()!.count >= limit
  );
}
