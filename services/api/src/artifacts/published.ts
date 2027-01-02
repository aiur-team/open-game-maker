import type { Sqlite } from '@ogm/db';

import { prepared } from '../app/prepared.js';
import type { AppDeps } from '../app/types.js';
import { buildHistory } from '../design/snapshot.js';
import { closedByFileGrants } from '../games/file-grants.js';
import { cleared, clearedAt, playersHad } from '../input-checks/gate.js';
import { heldBack, holdEndedAt } from '../releases/build-hold.js';
import {
  failedReleasePrefix,
  failedReleaseSnapshotPrefix,
  RELEASE_HASH,
  releaseCheck,
  releaseCheckPrefix,
  releaseFailed,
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

const mainBuildQuery = prepared((sqlite: Sqlite) =>
  sqlite.prepare<[string, string], { build_id: string }>(`
    SELECT b.id AS build_id FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.id = br.latest_build_id AND b.game_id = g.id
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
  `),
);

const mainBuild = (deps: AppDeps, gameId: string) => mainBuildQuery(deps.sqlite).get(gameId, releaseCheckPrefix);

const releasedBuildQuery = prepared((sqlite: Sqlite) =>
  sqlite.prepare<[string, string], { build_id: string; release_id: string; visibility: string }>(`
    SELECT b.id AS build_id, r.id AS release_id, g.visibility FROM games g
    JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
    JOIN builds b ON b.id = r.build_id AND b.game_id = g.id
    JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = b.id
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
  `),
);

const releasedBuild = (deps: AppDeps, gameId: string) =>
  releasedBuildQuery(deps.sqlite).get(gameId, releaseCheckPrefix);

/** Whether people who did not make this build may play it: it was released, or passed the input check (#4531) and nobody
 * holds it back (#4868). */
const openToPlayers = (deps: AppDeps, gameId: string, buildId: string): boolean =>
  playersHad(deps, gameId, buildId) || (cleared(deps, buildId) && !heldBack(deps, buildId));

/**
 * Main's build for people who did not make it: the newest one that passed the input check (#4531), or that was released,
 * which is asked for the same. `rev` is the last design it had, set only when main has a newer build by now.
 */
function playersMainBuild(deps: AppDeps, gameId: string): { buildId: string; rev?: number } | undefined {
  const open = (buildId: string) => openToPlayers(deps, gameId, buildId);
  const newest = mainBuild(deps, gameId)?.build_id;
  if (newest && open(newest)) return { buildId: newest };
  const main = deps.sqlite
    .prepare<[string], { id: string }>(
      `SELECT br.id FROM branches br JOIN games g ON g.id = br.game_id
       WHERE g.id = ? AND g.delisted_at IS NULL AND br.name = 'main'`,
    )
    .get(gameId);
  if (!main) return undefined;
  const whole = deps.sqlite.prepare<[string]>(
    "SELECT 1 FROM builds WHERE id = ? AND status = 'tested' AND artifact = 'present'",
  );
  return buildHistory(deps.sqlite, main.id).find(
    ({ buildId }) =>
      buildId !== newest && whole.get(buildId) && releaseCheck(deps, buildId) !== 'failed' && open(buildId),
  );
}

/* The version players get. `released` says that its release decides the design as well, not the head of main.
 * With the release gate off, a listed game plays its live release: every publish moves main first, so main can hold a
 * build whose release was refused (#3731). Any other game plays main's tested build: a private game's newest builds
 * reach its family without a release once they passed the input check, and before #1473 no game had one (#1505). */
export function playerBuild(
  deps: AppDeps,
  gameId: string,
): { buildId: string; released: boolean; rev?: number } | undefined {
  const release = releasedBuild(deps, gameId);
  if (deps.config.artifactReleaseGate) return release && { buildId: release.build_id, released: true };
  if (release?.visibility === 'listed' && !releaseFailed(deps, release.release_id))
    return { buildId: release.build_id, released: true };
  const main = playersMainBuild(deps, gameId);
  return main && { ...main, released: false };
}

export function currentPublishedBuild(deps: AppDeps, gameId: string): string | undefined {
  return playerBuild(deps, gameId)?.buildId;
}

/** The version the people who make a game work on. With the release gate off that is main's, refused release or not. */
export function newestBuild(deps: AppDeps, gameId: string): string | undefined {
  return deps.config.artifactReleaseGate ? currentPublishedBuild(deps, gameId) : mainBuild(deps, gameId)?.build_id;
}

/** Whether anybody, its makers included, can play the game at all. */
export const hasPlayableBuild = (deps: AppDeps, gameId: string): boolean =>
  (currentPublishedBuild(deps, gameId) ?? newestBuild(deps, gameId)) !== undefined;

/* A player may hold either the current published build or the released one: with the release gate off a private game
 * plays main while the play shell can still frame its release (#3422). */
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
 * Follow the live release's predecessors because failed-release recovery can skip releases in sequence order. With the
 * release gate off, main's next build replaces every build of a game that plays main, and one that was never released. */
export function recentlySupersededBuild(deps: AppDeps, gameId: string, buildId: string, now = Date.now()): boolean {
  const supersededAt = buildSupersededAt(deps, gameId, buildId);
  return supersededAt !== undefined && now - supersededAt < SUPERSEDED_BUILD_GRACE_MS;
}

/** When a newer build replaced one players were served; undefined if none did or the build was revoked. Without
 * `mainFallback` only a replaced release counts, never a build that was only on main. */
export function buildSupersededAt(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  mainFallback = true,
): number | undefined {
  if (releaseCheck(deps, buildId) === 'failed' || closedByFileGrants(deps.db, buildId)) return undefined;
  const gateOff = !deps.config.artifactReleaseGate;
  const release = deps.sqlite
    .prepare<[string, string, number, string, string], { superseded_at: string | null }>(
      `
    WITH RECURSIVE target AS (
      SELECT game_id, build_id, MIN(seq) AS first_seq FROM releases
      WHERE game_id = ? AND build_id = ? GROUP BY game_id, build_id
    ), serving(id, build_id, seq, predecessor_id, kind, published_at, superseded_at) AS (
      SELECT r.id, r.build_id, r.seq, r.predecessor_release_id, r.kind, r.published_at, NULL
      FROM target t JOIN games g ON g.id = t.game_id
      JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
      WHERE g.delisted_at IS NULL AND (g.release_state = 'released' OR ?) AND r.seq > t.first_seq
        AND r.build_id <> t.build_id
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
      AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id || ':' || ${RELEASE_HASH})
  `,
    )
    .get(gameId, buildId, gateOff ? 1 : 0, failedReleasePrefix, failedReleaseSnapshotPrefix);
  if (release) return instant(release.superseded_at);
  if (!gateOff || !mainFallback || !openToPlayers(deps, gameId, buildId)) return undefined;
  const newer = deps.sqlite
    .prepare<[string, string, number], { id: string; created_at: string }>(
      `
    SELECT n.id, n.created_at FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.id = ? AND b.game_id = g.id AND b.branch_id = br.id
    JOIN builds n ON n.game_id = g.id AND n.branch_id = br.id AND n.created_at > b.created_at
    WHERE g.id = ? AND g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
      AND n.status = 'tested' AND n.artifact = 'present'
      AND NOT (? AND EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.build_id = b.id))
      AND NOT EXISTS (SELECT 1 FROM releases rb WHERE rb.game_id = g.id AND rb.kind = 'rollback' AND rb.build_id <> b.id
        -- A build that never had a release counts as rolled back past by any rollback published after it was made.
        AND COALESCE(rb.seq > (SELECT MAX(r.seq) FROM releases r WHERE r.game_id = g.id AND r.build_id = b.id),
          rb.published_at > b.created_at))
  `,
    )
    .all(buildId, gameId, playerBuild(deps, gameId)?.released ? 1 : 0);
  // Players moved on when a newer build was opened to them, which can be long after it was made; one that never was
  // replaced nothing.
  const moved = newer
    .filter(({ id }) => openToPlayers(deps, gameId, id))
    .map(({ id, created_at }) =>
      Math.max(Date.parse(created_at), clearedAt(deps, id) ?? 0, holdEndedAt(deps, id) ?? 0),
    );
  return moved.length ? Math.min(...moved) : undefined;
}

function instant(iso: string | null): number | undefined {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? at : undefined;
}
