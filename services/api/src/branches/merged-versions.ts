import { MergePlanSchema, type OfferTake } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

/**
 * What a commit says of the versions a branch took in after one revision and up to another: where they stand in git. One
 * that ever took an offer is left out until Main has its files, because git would take them for merged and then removed.
 * That holds after the offer was undone in it too: the version's commits still have it.
 */
export function mergedVersions(sqlite: Sqlite, branchId: string, afterRev = 0, toRev: number): { merged?: string[] } {
  const merged = sqlite
    .prepare<[string, number, number], string>(
      `SELECT DISTINCT source.git_sha
       FROM merge_plans plan
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       JOIN branches source ON source.id = plan.source_branch_id
       WHERE plan.target_branch_id = ? AND plan.rolled_back_tx_id IS NULL
         AND source.game_id = plan.game_id
         AND (plan.plan_json ->> '$.carries.onMain' IS NOT NULL OR NOT EXISTS (
           SELECT 1 FROM merge_plans took
           WHERE took.target_branch_id = source.id AND took.landed_tx_id IS NOT NULL
             AND took.plan_json ->> '$.offeredCommit' IS NOT NULL))
         AND landed.rev > ? AND landed.rev <= ? AND source.name <> 'main' AND source.git_sha IS NOT NULL`,
    )
    .pluck()
    .all(branchId, afterRev, toRev);
  return merged.length ? { merged } : {};
}

/** The offer that a version took in after one revision and up to another, with what its owner kept (#4912). */
export function takenOffer(sqlite: Sqlite, branchId: string, afterRev: number, toRev: number): { taken?: OfferTake } {
  const plans = sqlite
    .prepare<[string, number, number], string>(
      `SELECT plan.plan_json
       FROM merge_plans plan
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       WHERE plan.target_branch_id = ? AND plan.rolled_back_tx_id IS NULL AND landed.rev > ? AND landed.rev <= ?`,
    )
    .pluck()
    .all(branchId, afterRev, toRev);
  /* Taking an offer starts a version of its own, so there is one at most. */
  const plan = plans.map((json) => MergePlanSchema.parse(JSON.parse(json))).find(({ offeredCommit }) => offeredCommit);
  if (!plan) return {};
  const keep = plan.conflicts.flatMap(({ saved, resolution }) =>
    saved && resolution === 'theirs' ? [`${saved.kind}/${saved.id}`] : [],
  );
  return { taken: { sha: plan.offeredCommit!, keep } };
}

/** The offers whose files were merged into Main here, and whether git has them there too. The oldest comes first. */
export function landedOffers(sqlite: Sqlite, gameId: string): { id: string; waits: boolean }[] {
  return sqlite
    .prepare<[string], { id: string; onMain: string | null }>(
      `SELECT id, plan_json ->> '$.carries.onMain' AS onMain FROM merge_plans
       WHERE game_id = ? AND landed_tx_id IS NOT NULL AND rolled_back_tx_id IS NULL
         AND plan_json ->> '$.carries.sha' IS NOT NULL
       ORDER BY created_at, id`,
    )
    .all(gameId)
    .map(({ id, onMain }) => ({ id, waits: onMain === null }));
}
