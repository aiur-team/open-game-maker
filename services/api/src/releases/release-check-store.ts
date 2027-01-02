import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';

export const releaseCheckPrefix = 'game-release-check:';
export const failedReleasePrefix = 'game-failed-release:';
export const failedReleaseSnapshotPrefix = 'game-failed-release-snapshot:';
export const failedCandidateRevisionPrefix = 'game-failed-candidate-revision:';
const passedRevisionPrefix = 'game-release-check-rev:';
const refusedPromotionPrefix = 'game-release-promotion-refused:';
export const releaseCheckActor = 'u_00000000000000000000000000';

/** What another look can change: the release goes on waiting. */
export const ASK_AGAIN = new Set([
  'design_superseded',
  'release_check_required',
  'release_policy_changed',
  'input_check_required',
  'build_held',
]);

type ReleaseCheck = 'pending' | 'passed' | 'failed';

export function releaseCheck(deps: AppDeps, buildId: string): ReleaseCheck | undefined {
  const value = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(releaseCheckPrefix + buildId)?.value;
  return value === 'pending' || value === 'passed' || value === 'failed' ? value : undefined;
}

export function recordReleaseCheck(deps: AppDeps, buildId: string, result: ReleaseCheck): void {
  deps.sqlite
    .prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value
       WHERE app_meta.value <> 'failed'`,
    )
    .run(releaseCheckPrefix + buildId, result);
}

export function passedReleaseRevision(deps: AppDeps, buildId: string): number | undefined {
  const value = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(passedRevisionPrefix + buildId)?.value;
  return value === undefined ? undefined : Number(value);
}

export function recordReleasePass(deps: AppDeps, buildId: string, designRev: number): void {
  deps.sqlite
    .transaction(() => {
      if (releaseCheck(deps, buildId) === 'failed') return;
      recordReleaseCheck(deps, buildId, 'passed');
      deps.sqlite
        .prepare(
          'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(passedRevisionPrefix + buildId, String(designRev));
    })
    .immediate();
}

export function invalidateReleasePass(deps: AppDeps, buildId: string, designRev: number): void {
  const cleared = deps.sqlite
    .prepare('DELETE FROM app_meta WHERE key = ? AND value = ?')
    .run(passedRevisionPrefix + buildId, String(designRev));
  if (cleared.changes > 0) recordReleaseCheck(deps, buildId, 'pending');
}

export function promotionRefused(deps: AppDeps, buildId: string, designRev: number): boolean {
  return !!deps.sqlite
    .prepare('SELECT 1 FROM app_meta WHERE key = ?')
    .get(refusedPromotionPrefix + buildId + ':' + designRev);
}

export function recordPromotionRefusal(deps: AppDeps, buildId: string, designRev: number): void {
  deps.sqlite
    .prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, 'failed')")
    .run(refusedPromotionPrefix + buildId + ':' + designRev);
}

export function releaseCheckEnabled(deps: AppDeps): boolean {
  return deps.config.gameReleaseCheck === true && deps.config.artifactReleaseGate === true;
}

export function skipSupersededCandidates(deps: AppDeps, branchId: string, buildId: string | null = null): boolean {
  return deps.sqlite
    .transaction(() => {
      const skipped = deps.sqlite
        .prepare<[string, string | null, string | null], { build_id: string }>(
          `UPDATE publish_checks SET publish_result = 'skipped'
           WHERE publish_result = 'pending' AND build_id IN (
             SELECT b.id FROM builds b JOIN branches br ON br.id = b.branch_id AND br.game_id = b.game_id
             WHERE br.id = ? AND b.id IS NOT br.latest_build_id AND (? IS NULL OR b.id = ?)
           ) RETURNING build_id`,
        )
        .all(branchId, buildId, buildId);
      const clear = deps.sqlite.prepare("DELETE FROM app_meta WHERE key = ? AND value = 'pending'");
      for (const row of skipped) clear.run(releaseCheckPrefix + row.build_id);
      return skipped.length > 0;
    })
    .immediate();
}

export function canAutomaticallyPublish(
  deps: AppDeps,
  game: { id: string; visibility: string; publishedReleaseId: string | null },
): boolean {
  if (game.visibility === 'listed' || game.publishedReleaseId !== null) return true;
  // A withdrawal leaves no pointer but the game was already eligible for automatic releases.
  return !!deps.sqlite
    .prepare(
      `SELECT 1 FROM releases r JOIN app_meta m ON m.key = ? || r.id
       WHERE r.game_id = ? LIMIT 1`,
    )
    .get(failedReleasePrefix, game.id);
}

export function releaseFailed(deps: AppDeps, releaseId: string): boolean {
  return !!deps.sqlite.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(failedReleasePrefix + releaseId);
}

/** `releaseHash` in SQL, of release `r` with snapshot `s`. */
export const RELEASE_HASH = `(s.sha256 || COALESCE(
  (SELECT ':' || p.sha256 FROM release_scene_pools p WHERE p.release_id = r.id), ''))`;

/** `contentHash` is the release's `releaseHash`. */
export function releaseSnapshotFailed(deps: AppDeps, buildId: string, contentHash: string): boolean {
  return !!deps.sqlite
    .prepare('SELECT 1 FROM app_meta WHERE key = ?')
    .get(failedReleaseSnapshotPrefix + buildId + ':' + contentHash);
}

export function candidateRevisionFailed(deps: AppDeps, buildId: string, designRev: number): boolean {
  return !!deps.sqlite
    .prepare('SELECT 1 FROM app_meta WHERE key = ?')
    .get(failedCandidateRevisionPrefix + buildId + ':' + designRev);
}

export function recordFailedCandidateRevision(deps: AppDeps, buildId: string, designRev: number): void {
  deps.sqlite
    .prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, 'failed')")
    .run(failedCandidateRevisionPrefix + buildId + ':' + designRev);
}

export function recordFailedRelease(deps: AppDeps, releaseId: string, buildId: string, contentHash: string): void {
  deps.sqlite
    .prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, 'failed'), (?, 'failed')")
    .run(failedReleasePrefix + releaseId, failedReleaseSnapshotPrefix + buildId + ':' + contentHash);
}

export function requireNoFailedCheck(deps: AppDeps, buildId: string, designRev: number): void {
  if (candidateRevisionFailed(deps, buildId, designRev)) throw new ReleaseError('release_check_failed', 409);
}

export function requireReleaseCheck(deps: AppDeps, buildId: string, designRev?: number): void {
  const check = releaseCheck(deps, buildId);
  if (check === 'failed') throw new ReleaseError('release_check_failed', 409);
  if (designRev === undefined || !deps.config.gameReleaseCheck) return;
  if (!releaseCheckEnabled(deps)) throw new ReleaseError('artifact_release_gate_required', 409);
  requireNoFailedCheck(deps, buildId, designRev);
  if (check === 'passed' && passedReleaseRevision(deps, buildId) === designRev) return;
  recordReleaseCheck(deps, buildId, 'pending');
  throw new ReleaseError('release_check_required', 409);
}

/** Every release of a design that failed, whatever its scenes (#3947). */
export function recordFailedDesign(deps: AppDeps, buildId: string, designHash: string): void {
  const releases = deps.sqlite
    .prepare<[string, string], { id: string; hash: string }>(
      `SELECT r.id, ${RELEASE_HASH} AS hash FROM releases r JOIN override_snapshots s ON s.id = r.snapshot_id
       WHERE r.build_id = ? AND s.sha256 = ?`,
    )
    .all(buildId, designHash);
  for (const { id, hash } of releases) recordFailedRelease(deps, id, buildId, hash);
}
