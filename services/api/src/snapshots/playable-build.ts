import { DesignDocSchema } from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';
import { closedByFileGrants } from '../games/file-grants.js';
import {
  failedReleasePrefix,
  RELEASE_HASH,
  releaseCheck,
  releaseFailed,
  releaseSnapshotFailed,
} from '../releases/release-check-store.js';

const CapturedDesignSchema = z.object({
  rev: z.number().int().nonnegative(),
  buildId: z.string(),
  doc: DesignDocSchema,
  private: z.boolean().optional(),
});

export function capturedSnapshotDesign(deps: AppDeps, gameId: string, buildId: string, snapshotId: string) {
  const row = deps.sqlite
    .prepare<[string, string, string], { playable_design: string | null; playable_release_id: string | null }>(
      'SELECT playable_design, playable_release_id FROM play_snapshots WHERE id = ? AND game_id = ? AND build_id = ?',
    )
    .get(snapshotId, gameId, buildId);
  if (!row) return undefined;
  if (!row.playable_design) return { design: undefined, releaseId: null };
  try {
    const design = CapturedDesignSchema.parse(JSON.parse(row.playable_design));
    if (design.buildId !== buildId) return undefined;
    return { design, releaseId: row.playable_release_id };
  } catch {
    return undefined;
  }
}

/** A failed release check or rollback can revoke a design even when its build is still published. */
export function isSnapshotReleaseAvailable(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  releaseId: string | null,
  capturedAt: string,
): boolean {
  if (releaseCheck(deps, buildId) === 'failed') return false;
  if (!releaseId) {
    // A pre-release capture lacks a release hash. A verdict for any release of the build can invalidate it.
    return !deps.sqlite
      .prepare<[string, string, string, string], { found: number }>(
        `SELECT 1 AS found FROM releases r WHERE r.game_id = ? AND (
           (r.kind = 'rollback' AND r.published_at >= ?) OR
           (r.build_id = ? AND EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || r.id))
         ) LIMIT 1`,
      )
      .get(gameId, capturedAt, buildId, failedReleasePrefix);
  }
  const release = deps.sqlite
    .prepare<[string, string, string], { snapshot_id: string; sha256: string }>(
      `SELECT r.snapshot_id, ${RELEASE_HASH} AS sha256 FROM releases r
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id AND s.build_id = r.build_id
       WHERE r.id = ? AND r.game_id = ? AND r.build_id = ?`,
    )
    .get(releaseId, gameId, buildId);
  if (!release || releaseFailed(deps, releaseId) || releaseSnapshotFailed(deps, buildId, release.sha256)) return false;
  const rollback = deps.sqlite
    .prepare<[string, string, string, string], { found: number }>(
      `SELECT 1 AS found FROM releases WHERE game_id = ? AND kind = 'rollback' AND snapshot_id <> ? AND seq > (
         SELECT MAX(seq) FROM releases WHERE game_id = ? AND snapshot_id = ?
       ) LIMIT 1`,
    )
    .get(gameId, release.snapshot_id, gameId, release.snapshot_id);
  return !rollback;
}

/**
 * A snapshot is not itself permission to view a draft: only a design recorded by the server while the build was
 * playable can authorize its historical files. Unpublishing, delisting, rollback and release checks can revoke access.
 */
export function isPlayableSnapshotBuild(deps: AppDeps, gameId: string, buildId: string, snapshotId: string): boolean {
  const row = deps.sqlite
    .prepare<
      [string, string, string],
      { playable: number; playable_release_id: string | null; published_release_id: string | null; created_at: string }
    >(
      `SELECT p.playable_public AS playable, p.playable_release_id, g.published_release_id, p.created_at
       FROM play_snapshots p JOIN games g ON g.id = p.game_id
       WHERE p.id = ? AND p.game_id = ? AND p.build_id = ? AND g.delisted_at IS NULL`,
    )
    .get(snapshotId, gameId, buildId);
  if (!row?.playable || (deps.config.artifactReleaseGate && !row.published_release_id)) return false;
  if (closedByFileGrants(deps.db, buildId)) return false;
  return isSnapshotReleaseAvailable(deps, gameId, buildId, row.playable_release_id, row.created_at);
}
