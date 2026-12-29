import { planProblem, withJobDispatchLock } from '@ogm/builder';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { newGamePlan } from '../game-creation/resume.js';
import { isTerminal } from '../jobs/state.js';
import { gameDrafts, type GameDraft } from '../new-game/drafts.js';

/*
 * New Game from outside (#4696): a developer's agent holds the conversation with its owner itself and hands the agreed
 * plan in. The draft skips our own model and starts agreed; the game, its repository and its job follow the same steps
 * as any other New Game, and the draft's `worker` makes the job one that nobody from the studio claims.
 */

type PlanBody = Omit<AgreedScope, 'session_id' | 'revision'>;

function requireFilablePlan(plan: PlanBody): void {
  const problem = planProblem(newGamePlan(plan));
  if (problem) throw new HttpError(400, 'plan_refused', problem);
}

/** Call inside the transaction that checked whether this person may start a new game. */
export function createExternalDraft(deps: AppDeps, creatorId: string, choices: ScopeChoices, plan: PlanBody) {
  requireFilablePlan(plan);
  const draft = gameDrafts.create(deps.db, { creatorId, choices, worker: 'external' });
  gameDrafts.agree(deps.db, draft.id, { ...plan, session_id: draft.id, revision: 1 });
  return gameDrafts.get(deps.db, draft.id)!;
}

/**
 * Takes the next revision of a plan. Handing in the current one again changes nothing, so a submission that stopped can
 * be repeated. Once the game has its job, the tickets follow the new plan: the job is filed again.
 */
export async function reviseExternalDraft(deps: AppDeps, draft: GameDraft, plan: AgreedScope): Promise<GameDraft> {
  if (draft.worker !== 'external') throw new HttpError(409, 'draft_not_external', 'this draft belongs to the app');
  if (plan.session_id !== draft.id) throw new HttpError(400, 'plan_refused', 'the plan names another draft');
  requireFilablePlan(plan);
  const job = newGameJob(deps, draft.gameId);
  // Intake files under the same lock, so it never ends the filing of an older plan over a newer one.
  return job ? withJobDispatchLock(job.id, async () => revise(deps, draft.id, plan)) : revise(deps, draft.id, plan);
}

function newGameJob(deps: AppDeps, gameId: string | null) {
  if (gameId === null) return undefined;
  return deps.db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.gameId, gameId), eq(schema.jobs.kind, 'new_game')))
    .get();
}

function revise(deps: AppDeps, draftId: string, plan: AgreedScope): GameDraft {
  const { draft, refile } = deps.sqlite
    .transaction(() => {
      const current = gameDrafts.get(deps.db, draftId);
      if (!current) throw new HttpError(404, 'draft_not_found');
      if (plan.revision === current.revision && JSON.stringify(plan) === current.scope) return { draft: current };
      if (plan.revision !== current.revision + 1)
        throw new HttpError(
          409,
          'plan_revision_conflict',
          `revision ${current.revision} is handed in; a changed plan is revision ${current.revision + 1}`,
          { revision: current.revision },
        );
      const job = newGameJob(deps, current.gameId);
      if (job && isTerminal(job.state)) throw new HttpError(409, 'plan_closed', 'the work on this plan has ended');
      gameDrafts.replaceScope(deps.db, draftId, plan);
      const revised = gameDrafts.get(deps.db, draftId)!;
      if (!job) return { draft: revised };
      const state = job.state === 'queued' ? 'queued' : 'admitted';
      deps.db
        .update(schema.jobs)
        .set({
          plan: JSON.stringify(newGamePlan(plan)),
          complexity: plan.complexity,
          state,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.jobs.id, job.id))
        .run();
      return { draft: revised, refile: { jobId: job.id, gameId: job.gameId, state } as const };
    })
    .immediate() as { draft: GameDraft; refile?: { jobId: string; gameId: string; state: 'queued' | 'admitted' } };
  if (refile) deps.events.emit('job.changed', refile);
  return draft;
}
