import type { AppDeps } from '../app/types.js';
import { closedByFileGrants } from '../games/file-grants.js';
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
    SELECT g.id AS game_id, b.id AS build_id, CASE WHEN g.test = 1 THEN 'private' ELSE g.visibility END AS visibility FROM games g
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

/* A player may hold either the current published build or the released one: with the release gate off they differ
 * when a publish failed after its build step, and the play shell frames the release (#3422). */
export function servesBuild(deps: AppDeps, gameId: string, buildId: string): boolean {
  return (
    currentPublishedBuild(deps, gameId) === buildId ||
    publishedBuilds(deps).some((build) => build.game_id === gameId && build.build_id === buildId)
  );
}

/** How long a player grant keeps the build it was issued for after a newer build or release replaces it. */
export const SUPERSEDED_BUILD_GRACE_MS = 2 * 60 * 60_000;

/* Every publish replaced the current build, and each open game then 404ed the files it had not loaded yet: Blobs
 * logged ~70 `not_allowed` denials on 2026-12-05, each seconds after a newer build (#2090). A build a player already
 * holds a grant for stays playable for a while after its latest release is replaced by a new publish; a delist, an
 * unpublish or a rollback away from it still revokes it at once, and no new grant is issued for a replaced build.
 * Follow the live release's predecessors because failed-release recovery can skip releases in sequence order. */
export function recentlySupersededBuild(deps: AppDeps, gameId: string, buildId: string, now = Date.now()): boolean {
  if (releaseCheck(deps, buildId) === 'failed' || closedByFileGrants(deps.db, buildId)) return false;
  const row = deps.config.artifactReleaseGate
    ? deps.sqlite
        .prepare<[string, string, string, string], { superseded_at: string | null }>(
          `
    WITH RECURSIVE target AS (
      SELECT game_id, build_id, MIN(seq) AS first_seq FROM releases
      WHERE game_id = ? AND build_id = ? GROUP BY game_id, build_id
    ), serving(id, build_id, seq, predecessor_id, kind, published_at, superseded_at) AS (
      SELECT r.id, r.build_id, r.seq, r.predecessor_release_id, r.kind, r.published_at, NULL
      FROM target t JOIN games g ON g.id = t.game_id
      JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
      WHERE g.delisted_at IS NULL AND g.release_state = 'released' AND r.seq > t.first_seq AND r.build_id <> t.build_id
      UNION ALL
      SELECT r.id, r.build_id, r.seq, r.predecessor_release_id, r.kind, r.published_at, serving.published_at
      FROM serving JOIN releases r ON r.id = serving.predecessor_id
      JOIN target t ON t.game_id = r.game_id
      WHERE serving.kind = 'publish' AND serving.build_id <> t.build_id AND r.seq < serving.seq AND r.seq >= t.first_seq
    )
    SELECT serving.superseded_at FROM serving
    JOIN target t ON t.build_id = serving.build_id
    JOIN releases r ON r.id = serving.id
    JOIN builds b ON b.id = t.build_id AND b.game_id = t.game_id
    JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = t.game_id AND s.build_id = b.id
    WHERE b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || r.id)
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id || ':' || s.sha256)
  `,
        )
        .get(gameId, buildId, failedReleasePrefix, failedReleaseSnapshotPrefix)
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
