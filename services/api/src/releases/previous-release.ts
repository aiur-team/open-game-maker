import type { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { requireReleaseArtifact, uploadReleaseArtifact } from './artifact.js';
import { ReleaseError } from './errors.js';
import {
  failedReleasePrefix,
  failedReleaseSnapshotPrefix,
  RELEASE_HASH,
  releaseCheckPrefix,
} from './release-check-store.js';
import { requireReleasePolicy, type ReleaseRuntime } from './service.js';

type RollbackTarget = { releaseId: string; gameId: string; id: string; artifactPath: string; snapshotHash: string };

/** The newest release before this one that players can have, and that does not hold what failed. */
export async function previousPlayableRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  game: typeof schema.games.$inferSelect,
  failed: { id: string; buildId: string; snapshotHash: string },
  /** The design failed, whatever its scenes; else only this exact release. */
  design: boolean,
  paidApisAllowed: boolean,
) {
  const predecessors = deps.sqlite
    .prepare<[string, string, string, string, string, string, string, string], RollbackTarget>(
      `WITH RECURSIVE chain(id, prior, seq) AS (
         SELECT id, predecessor_release_id, seq FROM releases WHERE id = ? AND game_id = ?
         UNION ALL
         SELECT r.id, r.predecessor_release_id, r.seq FROM releases r
         JOIN chain c ON r.id = c.prior AND r.seq < c.seq WHERE r.game_id = ?
       )
       SELECT r.id AS releaseId, b.game_id AS gameId, b.id, b.artifact_path AS artifactPath, ${RELEASE_HASH} AS snapshotHash
       FROM chain c JOIN releases r ON r.id = c.id
       JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id AND s.build_id = b.id
       WHERE (b.id <> ? OR ${design ? 's.sha256' : RELEASE_HASH} <> ?) AND b.status = 'tested' AND b.artifact = 'present'
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || r.id)
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id || ':' || ${RELEASE_HASH})
       ORDER BY c.seq DESC`,
    )
    .all(
      failed.id,
      game.id,
      game.id,
      failed.buildId,
      design ? failed.snapshotHash.split(':')[0]! : failed.snapshotHash,
      releaseCheckPrefix,
      failedReleasePrefix,
      failedReleaseSnapshotPrefix,
    );
  for (const predecessor of predecessors) {
    try {
      await requireReleaseArtifact(deps, predecessor);
      await requireReleasePolicy(deps, runtime, predecessor, game, paidApisAllowed);
      return await uploadReleaseArtifact(deps, predecessor, true);
    } catch (error) {
      if (!(error instanceof ReleaseError) || (error.code !== 'artifact_missing' && error.status !== 422)) throw error;
    }
  }
  return null;
}

/** The games repository or its gate did not answer: that says nothing about the game. */
export const sourceGateUnavailable = (error: ReleaseError) =>
  error.code === 'gate_refused' &&
  error.payload &&
  'verdict' in error.payload &&
  error.payload.verdict.reasons.some(
    ({ code, detail }) =>
      code === 'denylist' &&
      (detail.startsWith('gate error:') ||
        detail === 'blocklist unavailable' ||
        detail === 'github rate limited' ||
        detail === 'main moved during design fold'),
  );
