import { DesignDocSchema } from '@ogm/contracts';
import { z } from 'zod';

import type { AppDeps } from '../app/types.js';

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

/** A rollback away from this precise release design revokes player access, even on the same build. */
export function isReleasedDesignAvailable(deps: AppDeps, gameId: string, buildId: string, releaseId: string): boolean {
  const release = deps.sqlite
    .prepare<[string, string, string], { snapshot_id: string }>(
      'SELECT snapshot_id FROM releases WHERE id = ? AND game_id = ? AND build_id = ?',
    )
    .get(releaseId, gameId, buildId);
  if (!release) return false;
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
 * playable can authorize its historical files. Unpublishing, delisting and rollback still revoke access.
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
  if (row.playable_release_id) {
    return isReleasedDesignAvailable(deps, gameId, buildId, row.playable_release_id);
  }
  const rollback = deps.sqlite
    .prepare<[string, string], { found: number }>(
      "SELECT 1 AS found FROM releases WHERE game_id = ? AND kind = 'rollback' AND published_at >= ? LIMIT 1",
    )
    .get(gameId, row.created_at);
  return !rollback;
}
