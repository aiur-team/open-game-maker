import type { AppDeps } from '../app/types.js';
import { proofOf } from './gate.js';

/** A publish whose upload broke off leaves its row behind; it holds nothing up for longer than this. */
const PUBLISH_MS = 30 * 60_000;

/** Whether a game's build is on its way in now, so that its release is about to wait for a check. */
export function publishRuns(deps: AppDeps, now: number): boolean {
  return deps.sqlite
    .prepare<[], { at: string }>(
      `SELECT p.created_at AS at FROM publish_checks p LEFT JOIN builds b ON b.id = p.build_id
       WHERE p.surface = 'game' AND p.publish_result = 'pending' AND (p.build_id IS NULL OR b.status = 'building')`,
    )
    .all()
    .some(({ at }) => now - Date.parse(at) < PUBLISH_MS);
}

/**
 * The next build to play: first one that a release waits for, private games included, then a game's newest build, which
 * its private players wait for, and last what is playable without a pass, so that the list of exceptions says why.
 * While a publish runs, only the first kind starts.
 */
export function nextInputCheck(
  deps: AppDeps,
  rests: (build: { gameId: string; buildId: string }) => boolean,
  now: number,
) {
  const rows = deps.sqlite
    .prepare<[], { gameId: string; buildId: string; rank: number }>(
      `SELECT gameId, buildId, MIN(rank) AS rank FROM (
         SELECT p.game_id AS gameId, p.build_id AS buildId, 0 AS rank, b.created_at AS at FROM publish_checks p
           JOIN builds b ON b.id = p.build_id JOIN branches br ON br.id = b.branch_id
           JOIN games g ON g.id = p.game_id
           WHERE b.status = 'tested' AND b.artifact = 'present'
             AND (p.publish_result = 'pending' OR (p.publish_result = 'skipped_private' AND g.delisted_at IS NULL AND br.latest_build_id = b.id))
         UNION ALL
         SELECT g.id, b.id, 1, b.created_at FROM games g JOIN branches br ON br.game_id = g.id AND br.name = 'main'
           JOIN builds b ON b.id = br.latest_build_id
           WHERE g.delisted_at IS NULL AND b.status = 'tested' AND b.artifact = 'present'
             AND (b.job_id IS NOT NULL OR g.forked_from_game_id IS NOT NULL)
         UNION ALL
         SELECT g.id, b.id, 2, b.created_at FROM games g JOIN releases r ON r.id = g.published_release_id
           JOIN builds b ON b.id = r.build_id WHERE g.delisted_at IS NULL AND b.artifact = 'present'
       ) GROUP BY buildId ORDER BY rank, MAX(at) DESC`,
    )
    .all();
  const next = rows.find((row) => !proofOf(deps, 'check', row.buildId) && !rests(row));
  return next && (next.rank === 0 || !publishRuns(deps, now)) ? next : undefined;
}
