import { createHash, randomUUID } from 'node:crypto';

import { planProblem } from '@ogm/builder';
import type { GamePlan, HeldGamePlan, JobPlan } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { sizeFor } from '../jobs/admission.js';
import type { JobRow } from '../jobs/repo.js';
import { allowScopeStart } from '../scope/rate-limit.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';
import { settled } from '../worker-progress/work-view.js';

const refuse = (reason: string) => new HttpError(400, 'plan_refused', reason);

/** Every `issue` of the plan must be a ticket of this game, by the rule of a ticket's own page. */
async function requireOwnTickets(deps: AppDeps, game: GameRow, slug: string, plan: GamePlan): Promise<void> {
  const issues = plan.tickets.flatMap(({ issue }) => issue ?? []);
  const twice = issues.find((issue, index) => issues.indexOf(issue) !== index);
  if (twice !== undefined) throw refuse(`two steps point at #${twice}`);
  if (issues.length === 0) return;
  const { trackerTicket, trackerTickets } = deps.registry;
  const unavailable = () => new HttpError(503, 'tickets_unavailable', 'the tickets of this game cannot be read now');
  if (!trackerTicket || !trackerTickets) throw unavailable();
  const repo = { owner: game.githubOwner!, name: game.githubRepo! };
  const scope = ticketScope(deps.db, game.id, slug, `${repo.owner}/${repo.name}`);
  // One list has most of them, so only the closed ones are asked for one by one.
  const open = await trackerTickets(repo, 'open').catch(() => null);
  const reads = await settled(
    issues,
    async (issue) =>
      open?.tickets.find(({ ticket }) => ticket === String(issue)) ??
      (await trackerTicket(repo, String(issue), { includeClosed: true })),
  );
  for (const [index, read] of reads.entries()) {
    if (read.status === 'rejected') throw unavailable();
    if (!read.value || !belongsToGame(read.value, scope)) throw refuse(`#${issues[index]} is no ticket of this game`);
  }
}

function held(db: Db, job: JobRow, plan: GamePlan, created: boolean): HeldGamePlan {
  const rows = db.select().from(schema.jobTickets).where(eq(schema.jobTickets.jobId, job.id)).all();
  return {
    planId: job.id,
    created,
    steps: plan.tickets.map(({ key, issue }) => ({
      key,
      issue: issue ?? rows.find((row) => row.key === key)?.issueNumber,
    })),
  };
}

/**
 * Takes a plan for a game that exists (#5036). It becomes a job that the studio does not build: intake files its parent
 * and a ticket for each step that has none, and queues nothing. A plan never changes, so the same one again is the one
 * that is held, and a different one stands beside it.
 */
export async function handInPlan(
  deps: AppDeps,
  game: GameRow,
  creatorId: string,
  plan: GamePlan,
): Promise<HeldGamePlan> {
  const { complexity, tickets, ...about } = plan;
  const jobPlan: JobPlan = {
    ...about,
    tickets: tickets.map((step) => ({
      ...step,
      skills: step.skills ?? [],
      acceptanceCriteria: step.acceptanceCriteria ?? [],
    })),
  };
  const problem = planProblem(jobPlan);
  if (problem) throw refuse(problem);
  if (!game.slug || !game.githubOwner || !game.githubRepo) throw new HttpError(409, 'game_has_no_repository');
  const idempotencyKey = `plan:${game.id}:${createHash('sha256').update(JSON.stringify(plan)).digest('hex')}`;
  const find = () =>
    deps.db
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.gameId, game.id), eq(schema.jobs.idempotencyKey, idempotencyKey)))
      .get();
  const before = find();
  if (before?.state === 'cancelled' || before?.state === 'failed')
    throw new HttpError(409, 'plan_closed', 'this plan was stopped; hand in a changed one');
  if (before) return held(deps.db, before, plan, false);
  if (!allowScopeStart(deps, creatorId)) throw new HttpError(429, 'scope_rate_limited');
  await requireOwnTickets(deps, game, game.slug, plan);

  const at = new Date().toISOString();
  const { job, created } = deps.sqlite
    .transaction(() => {
      const meanwhile = find();
      if (meanwhile) return { job: meanwhile, created: false };
      const row = deps.db
        .insert(schema.jobs)
        .values({
          id: `j_${randomUUID()}`,
          gameId: game.id,
          branchId: 'main',
          creatorId,
          kind: 'feature',
          complexity,
          state: 'admitted',
          start: 'now',
          slot: 'edit',
          // The studio builds none of it, so it takes no slot and none of the budget.
          worker: 'external',
          releasedAt: at,
          plan: JSON.stringify(jobPlan),
          reservation: JSON.stringify({
            amountMicroUsd: 0,
            sizeClass: sizeFor('feature', complexity),
            confidence: 'low',
          }),
          hardCapMicroUsd: 0,
          idempotencyKey,
          createdAt: at,
          updatedAt: at,
        })
        .returning()
        .get();
      return { job: row, created: true };
    })
    .immediate();
  if (created) deps.events.emit('job.changed', { jobId: job.id, gameId: game.id, state: 'admitted' });
  return held(deps.db, job, plan, created);
}
