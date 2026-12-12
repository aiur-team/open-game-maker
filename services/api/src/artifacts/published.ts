import type { AppDeps } from '../app/types.js';
import {
  failedReleasePrefix,
  failedReleaseSnapshotPrefix,
  releaseCheck,
  releaseCheckPrefix,
} from '../releases/release-check-store.js';

export type PublishedBuild = { game_id: string; build_id: string; visibility: string };

/** A pointer grants public access only when its release, snapshot, and tested build agree and the game is released. */
export function publishedBuilds(deps: AppDeps): PublishedBuild[] {
  return deps.sqlite
    .prepare<[string], PublishedBuild>(
      `
    SELECT g.id AS game_id, b.id AS build_id, g.visibility FROM games g
    JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
    JOIN builds b ON b.id = r.build_id AND b.game_id = g.id
    JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = b.id
    WHERE g.delisted_at IS NULL AND g.release_state = 'released' AND b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
  `,
    )
    .all(releaseCheckPrefix);
}

export function currentPublishedBuild(deps: AppDeps, gameId: string): string | undefined {
  if (!deps.config.artifactReleaseGate) {
    // Before #1473 a game's playable build was its main branch's tested build; no game has a release yet (#1505).
    return deps.sqlite
      .prepare<[string, string], { build_id: string }>(
        `
    SELECT b.id AS build_id FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.id = br.latest_build_id AND b.game_id = g.id
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
  `,
      )
      .get(gameId, releaseCheckPrefix)?.build_id;
  }
  return deps.sqlite
    .prepare<[string, string], { build_id: string }>(
      `
    SELECT b.id AS build_id FROM games g
    JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
    JOIN builds b ON b.id = r.build_id AND b.game_id = g.id
    JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = b.id
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
  `,
    )
    .get(gameId, releaseCheckPrefix)?.build_id;
}

/** How long a player grant keeps the build it was issued for after a newer build or release replaces it. */
export const SUPERSEDED_BUILD_GRACE_MS = 2 * 60 * 60_000;

/* Every publish replaced the current build, and each open game then 404ed the files it had not loaded yet: Blobs
 * logged ~70 `not_allowed` denials on 2026-12-05, each seconds after a newer build (#2090). A build a player already
 * holds a grant for stays playable for a while after its latest release is replaced by a new publish; a delist, an
 * unpublish or a rollback away from it still revokes it at once, and no new grant is issued for a replaced build. */
export function recentlySupersededBuild(deps: AppDeps, gameId: string, buildId: string, now = Date.now()): boolean {
  if (releaseCheck(deps, buildId) === 'failed') return false;
  const row = deps.config.artifactReleaseGate
    ? deps.sqlite
        .prepare<[string, string, string, string], { superseded_at: string | null }>(
          `
    SELECT n.published_at AS superseded_at FROM games g
    JOIN builds b ON b.id = ? AND b.game_id = g.id
    JOIN releases prior ON prior.game_id = g.id AND prior.seq = (
      SELECT MAX(r.seq) FROM releases r WHERE r.game_id = g.id AND r.build_id = b.id)
    JOIN override_snapshots s ON s.id = prior.snapshot_id AND s.game_id = g.id AND s.build_id = b.id
    JOIN releases n ON n.game_id = g.id AND n.seq = (
      SELECT MIN(x.seq) FROM releases x WHERE x.game_id = g.id AND x.seq > prior.seq)
    WHERE g.id = ? AND g.delisted_at IS NULL AND g.release_state = 'released' AND g.published_release_id IS NOT NULL
      AND b.status = 'tested' AND b.artifact = 'present' AND n.kind = 'publish'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || prior.id)
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id || ':' || s.sha256)
  `,
        )
        .get(buildId, gameId, failedReleasePrefix, failedReleaseSnapshotPrefix)
    : deps.sqlite
        .prepare<[string, string], { superseded_at: string | null }>(
          `
    SELECT MIN(n.created_at) AS superseded_at FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.id = ? AND b.game_id = g.id AND b.branch_id = br.id
    JOIN builds n ON n.game_id = g.id AND n.branch_id = br.id AND n.created_at > b.created_at
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND n.status = 'tested' AND n.artifact = 'present'
  `,
        )
        .get(buildId, gameId);
  const supersededAt = row?.superseded_at ? Date.parse(row.superseded_at) : NaN;
  return Number.isFinite(supersededAt) && now - supersededAt < SUPERSEDED_BUILD_GRACE_MS;
}
