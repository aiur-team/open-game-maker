import type { AppDeps } from '../app/types.js';
import { RELEASE_HASH } from './release-check-store.js';

export function currentRelease(deps: AppDeps, gameId: string) {
  return deps.sqlite
    .prepare<[string], { id: string; buildId: string; designRev: number; snapshotHash: string }>(
      `SELECT r.id, r.build_id AS buildId, s.head_rev AS designRev, ${RELEASE_HASH} AS snapshotHash FROM games g
       JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id AND s.build_id = r.build_id
       WHERE g.id = ? AND g.delisted_at IS NULL`,
    )
    .get(gameId);
}

/** The live release, when it is of exactly this build and design. */
export function liveDesign(deps: AppDeps, gameId: string, buildId: string, designRev: number | undefined) {
  const live = currentRelease(deps, gameId);
  return live?.buildId === buildId && live.designRev === designRev ? live : undefined;
}
