import type { DesignDoc } from '@ogm/contracts';
import { currentPublishedBuild, playerBuild } from '../artifacts/published.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { publishedSnapshot } from '../design/published-snapshot.js';
import { getDesignRuntime } from '../design/routes.js';
import { snapshotAt } from '../design/snapshot.js';
import { resolveBranch } from '../design/store.js';
import { capturedSnapshotDesign, isPlayableSnapshotBuild, isSnapshotReleaseAvailable } from './playable-build.js';

/** Record a player-visible design only while this exact build is the game's playable one. */
export async function capturePlayableBuild(
  deps: AppDeps,
  gameId: string,
  buildId: string,
  sourceSnapshotId?: string,
  canEdit = false,
): Promise<{
  playableDesign?: { rev: number; buildId: string; doc: DesignDoc; private?: boolean };
  playableReleaseId?: string;
}> {
  if (sourceSnapshotId) {
    const source = capturedSnapshotDesign(deps, gameId, buildId, sourceSnapshotId);
    if (!source?.design) throw new HttpError(404, 'snapshot_not_found');
    const publicAccess = isPlayableSnapshotBuild(deps, gameId, buildId, sourceSnapshotId);
    if (!publicAccess && !canEdit) throw new HttpError(404, 'snapshot_not_found');
    return {
      playableDesign: { ...source.design, ...(publicAccess ? {} : { private: true }) },
      ...(publicAccess && source.releaseId ? { playableReleaseId: source.releaseId } : {}),
    };
  }
  const current = playerBuild(deps, gameId);
  if (current?.buildId !== buildId) return {};
  const game = () =>
    deps.sqlite
      .prepare<[string], { published_release_id: string | null }>('SELECT published_release_id FROM games WHERE id = ?')
      .get(gameId);
  const releaseId = game()?.published_release_id ?? null;
  const main = resolveBranch(deps.sqlite, gameId, 'main');
  // While main still has the players' build, an editor shares main's design, unpublished changes included.
  const sharesMain = canEdit && !deps.config.artifactReleaseGate && main.latestBuildId === buildId;
  const playableReleaseId = current.released && !sharesMain ? releaseId : null;
  const capturedAt = new Date().toISOString();
  const source = getDesignRuntime(deps).source;
  const design = playableReleaseId
    ? await publishedSnapshot(deps, source, gameId, buildId)
    : await snapshotAt(deps.sqlite, source, main.id, current.rev);
  if (
    design.buildId !== buildId ||
    currentPublishedBuild(deps, gameId) !== buildId ||
    (game()?.published_release_id ?? null) !== releaseId
  ) {
    throw new HttpError(409, 'snapshot_build_changed');
  }
  if (!isSnapshotReleaseAvailable(deps, gameId, buildId, playableReleaseId, capturedAt)) return {};
  return {
    playableDesign: { ...design, buildId },
    ...(playableReleaseId ? { playableReleaseId } : {}),
  };
}
