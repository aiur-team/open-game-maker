import { createHash, randomUUID } from 'node:crypto';

import type { JobPlan, Reservation } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, notInArray, type SQL } from 'drizzle-orm';

import { budgetDefaults } from '../budget/accounts.js';
import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { PUBLISH_ACTOR } from '../app/internal-auth.js';
import { type PublishOutcome, publishStaged, stageArtifact } from '../builds/publish.js';
import { withJobLock } from '../builds/job-lock.js';
import { publishContentKey, releasedBuild } from '../builds/resume-publish.js';
import { BadArchive } from '../builds/untar.js';
import type { GameRow } from '../games/games.js';
import { markTerminal } from '../jobs/spend-cap.js';
import { isTerminal } from '../jobs/state.js';
import { noteOverBuild } from '../releases/release-requirements.js';
import { assertPublishBinding, parsePublishBinding } from './publish-binding.js';

/** A checked operator upload can finish before its staged build advances the release. */
export function hasPendingOperatorRelease(db: Db, scope: SQL): boolean {
  return (
    db
      .select({ id: schema.publishChecks.id })
      .from(schema.publishChecks)
      .innerJoin(schema.games, eq(schema.games.id, schema.publishChecks.gameId))
      .innerJoin(schema.builds, eq(schema.builds.id, schema.publishChecks.buildId))
      .innerJoin(schema.jobs, eq(schema.jobs.id, schema.builds.jobId))
      .where(
        and(
          scope,
          eq(schema.jobs.creatorId, PUBLISH_ACTOR),
          eq(schema.jobs.state, 'done'),
          eq(schema.builds.status, 'tested'),
          eq(schema.publishChecks.publishResult, 'pending'),
        ),
      )
      .get() !== undefined
  );
}

/** Refuses while an operator publish or its release is open for the games in `scope`. */
export function refuseWhilePublishing(db: Db, scope: SQL): void {
  const publishing = db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .innerJoin(schema.games, eq(schema.games.id, schema.jobs.gameId))
    .where(
      and(
        scope,
        eq(schema.jobs.creatorId, PUBLISH_ACTOR),
        notInArray(schema.jobs.state, ['done', 'failed', 'cancelled']),
      ),
    )
    .get();
  if (publishing || hasPendingOperatorRelease(db, scope)) throw new HttpError(409, 'publish_binding_in_use');
}

export type PublishResult =
  | { state: 'done'; jobId: string; buildId: string }
  | { state: 'failed'; jobId: string; reason: string; errors?: string[] }
  | { state: 'refused'; jobId: string; reason: string };

// A registered game whose own tickets are not Game Maker jobs never stages a build through the daemon's
// `before_remove` hook, so the publisher has nothing to publish. The operator's path stands in for that upload: it
// writes the job row the publisher needs, stages the archive the operator built and hands both to `publishStaged`, so
// the build lands in the same release history as a merged agent build.
//
// The row is written `filed` with `releasedAt` set: the publisher needs a job that has not finished, while the
// instance must not count an operator action against a creator's job slot or its daemon's concurrency. A publish that
// throws before the publisher settles the row is settled here instead, so a refused archive leaves nothing behind.
// The same id with the same content is the same publish, sent again after an API restart (#3694): it keeps its row.
export function createPublishJob(
  deps: AppDeps,
  game: GameRow,
  gitSha: string,
  jobId?: string,
  expectedBinding?: string,
  content?: string,
): string {
  const at = new Date().toISOString();
  const id = jobId ?? `j_${randomUUID()}`;
  const plan: JobPlan = {
    title: `Publish ${game.title} at ${gitSha.slice(0, 12)}`,
    summary: 'Operator publish of a build for a registered game, staged and published through the build publisher.',
    scope: { included: [`games/${game.slug ?? game.id} at ${gitSha}`], excluded: [] },
    tickets: [
      {
        key: 'P1',
        skills: ['gm-core'],
        dependsOn: [],
        acceptanceCriteria: ['the staged build is served from the game page'],
      },
    ],
  };
  const reservation: Reservation = { amountMicroUsd: 0, sizeClass: 'small', confidence: 'low' };
  const binding = expectedBinding !== undefined ? parsePublishBinding(expectedBinding) : undefined;
  const idempotencyKey = content === undefined ? null : publishContentKey(id, content);
  deps.db.transaction(
    (tx) => {
      const stored = tx.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
      if (
        stored &&
        (stored.creatorId !== PUBLISH_ACTOR ||
          stored.gameId !== game.id ||
          idempotencyKey === null ||
          stored.idempotencyKey !== idempotencyKey)
      )
        throw new HttpError(409, 'publish_request_conflict');
      if (stored && isTerminal(stored.state)) return;
      if (binding) {
        if (binding.gameId !== game.id) throw new HttpError(409, 'publish_binding_changed');
        assertPublishBinding(tx, binding);
      }
      if (stored) return;
      tx.insert(schema.jobs)
        .values({
          id,
          gameId: game.id,
          branchId: 'main',
          creatorId: PUBLISH_ACTOR,
          kind: 'feature',
          complexity: 1,
          state: 'filed',
          start: 'now',
          startAt: null,
          slot: 'edit',
          plan: JSON.stringify(plan),
          reservation: JSON.stringify(reservation),
          hardCapMicroUsd: 0,
          usageMicroUsd: 0,
          releasedAt: at,
          idempotencyKey,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      noteOverBuild(tx, game.id, gitSha, id);
    },
    { behavior: 'immediate' },
  );
  return id;
}

/** What a publish that already released or ended answered, for a retry whose first answer was lost. */
function endedPublish(deps: AppDeps, jobId: string, checkId?: string): PublishResult | undefined {
  const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
  if (!job) return undefined;
  if (!isTerminal(job.state)) {
    // The API stopped between the release and the answer: releasing again would publish a second version.
    const buildId = releasedBuild(deps, job);
    if (!buildId) return undefined;
    if (checkId)
      deps.db
        .update(schema.publishChecks)
        .set({ buildId, publishResult: 'published' })
        .where(eq(schema.publishChecks.id, checkId))
        .run();
    settle(deps, jobId, 'done');
    return { state: 'done', jobId, buildId };
  }
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.jobId, jobId)).get();
  if (job.state === 'done' && build) return { state: 'done', jobId, buildId: build.id };
  const errors = job.failureReasons ? (JSON.parse(job.failureReasons) as string[]) : undefined;
  return { state: 'failed', jobId, reason: 'publish_ended', ...(errors ? { errors } : {}) };
}

export async function publishArchive(
  deps: AppDeps,
  game: GameRow,
  gitSha: string,
  archive: Buffer,
  requestId?: string,
  checkId?: string,
  expectedBinding?: string,
): Promise<PublishResult> {
  const id = requestId ?? `j_${randomUUID()}`;
  const content = createHash('sha256')
    .update(`${gitSha}\n${checkId ?? ''}\n`)
    .update(archive)
    .digest('hex');
  // The same publish sent twice at once runs once; the second send waits for its result.
  return withJobLock(`publish:${id}`, async () => {
    const jobId = createPublishJob(deps, game, gitSha, id, expectedBinding, content);
    return endedPublish(deps, jobId, checkId) ?? runPublish(deps, jobId, gitSha, archive, checkId);
  });
}

async function runPublish(
  deps: AppDeps,
  jobId: string,
  gitSha: string,
  archive: Buffer,
  checkId?: string,
): Promise<PublishResult> {
  try {
    await stageArtifact(deps, jobId, gitSha, archive, checkId);
  } catch (error) {
    if (checkId)
      deps.db
        .update(schema.publishChecks)
        .set({ publishResult: 'failed' })
        .where(eq(schema.publishChecks.id, checkId))
        .run();
    settle(deps, jobId);
    if (error instanceof BadArchive) return { state: 'refused', jobId, reason: error.message };
    throw error;
  }
  let outcome: PublishOutcome;
  try {
    outcome = await publishStaged(deps, jobId);
  } catch (error) {
    // The publisher settles its own failures; this covers a throw outside its try, so the row never stays unfinished.
    settle(deps, jobId);
    throw error;
  }
  if (outcome === null) {
    // The staged directory the publisher reads is gone; the row would otherwise sit unfinished forever.
    settle(deps, jobId);
    return { state: 'failed', jobId, reason: 'publish_not_started' };
  }
  return outcome.state === 'done'
    ? { state: 'done', jobId, buildId: outcome.buildId }
    : { state: 'failed', jobId, reason: outcome.reason, ...(outcome.errors ? { errors: outcome.errors } : {}) };
}

// The publisher's own failure path already settles the row; this covers the paths that never reach it.
function settle(deps: AppDeps, jobId: string, state: 'done' | 'failed' = 'failed'): void {
  try {
    const row = deps.db.select({ state: schema.jobs.state }).from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
    if (row === undefined || row.state === 'done' || row.state === 'failed' || row.state === 'cancelled') return;
    markTerminal(
      { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults: budgetDefaults(deps) },
      jobId,
      state,
    );
  } catch (error) {
    deps.log({
      event: 'publish_job_not_settled',
      jobId,
      reason: error instanceof Error ? error.name : 'unknown_error',
    });
  }
}
