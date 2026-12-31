import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { mergedVersions } from '../branches/merged-versions.js';

/**
 * Where the next save of a design into the game's files starts from: normally the save before it. A rollback puts the
 * files on main back, so a save from before it is not there any more. Starting from one would be refused, as if somebody
 * else had changed the game; the next save starts from the rollback's own commit.
 */
export function savedSource(deps: AppDeps, build: { id: string; gameId: string; branchId: string; gitSha: string }) {
  const rollback = deps.sqlite
    .prepare<[string], { seq: number; sha: string | null; buildId: string }>(
      `SELECT seq, source_sha AS sha, build_id AS buildId FROM releases
       WHERE game_id = ? AND kind = 'rollback' ORDER BY seq DESC LIMIT 1`,
    )
    .get(build.gameId);
  // After a rollback to another build, main has that build's code, which a save must not be put on.
  const restored = rollback?.buildId === build.id ? rollback.sha : null;
  const lastRelease = deps.sqlite
    .prepare<[string, string], number | null>(
      // Releases from before the column was there have only the commit of their snapshot.
      `SELECT MAX(r.seq) FROM releases r JOIN override_snapshots s ON s.id = r.snapshot_id
       WHERE r.game_id = ? AND COALESCE(r.source_sha, s.fold_sha) = ?`,
    )
    .pluck();
  /** Whether this save, if there is one, is still on main. */
  const isThere = (sha: string | null | undefined): sha is string => {
    if (!sha || !restored) return !!sha;
    const seq = lastRelease.get(build.gameId, sha) ?? null;
    return seq === null || seq > rollback!.seq;
  };
  return {
    isThere,
    /** What the save of revision `rev` goes on from, and the versions that were merged since the save before it. */
    after: (prior: { foldSha: string | null; headRev: number } | undefined, rev: number) => ({
      base: isThere(prior?.foldSha) ? prior.foldSha : (restored ?? build.gitSha),
      ...mergedVersions(deps.sqlite, build.branchId, prior?.headRev, rev),
    }),
  };
}

/** Notes the commit that has this snapshot's design in the game's files. */
export function savedAs(deps: AppDeps, snapshot: typeof schema.overrideSnapshots.$inferSelect, foldSha: string) {
  deps.db.update(schema.overrideSnapshots).set({ foldSha }).where(eq(schema.overrideSnapshots.id, snapshot.id)).run();
  return { ...snapshot, foldSha };
}

/** After a rollback: a save whose release never came is not on main any more, and nothing else tells. */
export function forgetUnreleasedSaves(deps: AppDeps, gameId: string): void {
  deps.sqlite
    .prepare(
      `UPDATE override_snapshots AS s SET fold_sha = (
         SELECT source_sha FROM releases WHERE snapshot_id = s.id ORDER BY seq DESC LIMIT 1
       )
       WHERE game_id = ? AND fold_sha IS NOT NULL
         AND fold_sha NOT IN (SELECT source_sha FROM releases WHERE game_id = s.game_id AND source_sha IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM releases WHERE snapshot_id = s.id AND source_sha IS NULL)`,
    )
    .run(gameId);
}
