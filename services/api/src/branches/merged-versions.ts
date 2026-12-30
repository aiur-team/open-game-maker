import type { Sqlite } from '@ogm/db';

/** What a commit says of the versions a branch took in after one revision and up to another: where they stand in git. */
export function mergedVersions(sqlite: Sqlite, branchId: string, afterRev = 0, toRev: number): { merged?: string[] } {
  const merged = sqlite
    .prepare<[string, number, number], string>(
      `SELECT DISTINCT source.git_sha
       FROM merge_plans plan
       JOIN design_transactions landed ON landed.id = plan.landed_tx_id
       JOIN branches source ON source.id = plan.source_branch_id
       WHERE plan.target_branch_id = ? AND plan.rolled_back_tx_id IS NULL
         AND landed.rev > ? AND landed.rev <= ? AND source.name <> 'main' AND source.git_sha IS NOT NULL`,
    )
    .pluck()
    .all(branchId, afterRev, toRev);
  return merged.length ? { merged } : {};
}
