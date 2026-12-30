import { MergePlanSchema, type OfferTake } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

/**
 * What a commit says of the versions a branch took in after one revision and up to another: where they stand in git. One
 * that brings an offer's files is left out until Main has them, because git would take them for merged and then removed.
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
         AND (plan.plan_json ->> '$.carries.sha' IS NULL OR plan.plan_json ->> '$.carries.onMain' IS NOT NULL)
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
