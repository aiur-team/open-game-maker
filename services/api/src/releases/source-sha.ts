import type { AppDeps } from '../app/types.js';

export function currentReleaseSource(deps: AppDeps, gameId: string, releaseId: string | null) {
  if (!releaseId) return null;
  return (
    deps.sqlite
      .prepare<[string, string], { id: string; buildId: string; sha: string | null; tag: string }>(
        `SELECT r.id, r.build_id AS buildId, r.git_tag AS tag,
       CASE WHEN r.source_sha IS NOT NULL THEN r.source_sha
            WHEN r.kind = 'publish' THEN COALESCE(s.fold_sha, b.git_sha) ELSE NULL END AS sha
     FROM releases r JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
     JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id
     WHERE r.id = ? AND r.game_id = ?`,
      )
      .get(releaseId, gameId) ?? null
  );
}
