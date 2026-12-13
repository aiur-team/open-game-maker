import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import { releaseCheckActor, releaseCheckPrefix } from './release-check-store.js';
import { requireReleaseArtifact } from './artifact.js';
import { publish, type ReleaseRuntime } from './service.js';

type Row = {
  gameId: string;
  slug: string;
  buildId: string | null;
  artifactPath: string | null;
  releaseId: string | null;
  releaseBuildId: string | null;
  designRev: number | null;
  releaseDesignRev: number | null;
};
type Status = 'ready' | 'needs_backfill' | 'no_playable_build' | 'unavailable_artifact' | 'unexpected_release';

async function artifactAvailable(deps: AppDeps, gameId: string, id: string, artifactPath: string): Promise<boolean> {
  try {
    await requireReleaseArtifact(deps, { gameId, id, artifactPath });
    return true;
  } catch (error) {
    if (error instanceof ReleaseError && error.code === 'artifact_missing') return false;
    throw error;
  }
}

export async function inspectReleaseBackfill(deps: AppDeps) {
  const rows = deps.sqlite
    .prepare<[string, string], Row>(
      `SELECT g.id AS gameId, COALESCE(g.slug, g.id) AS slug, b.id AS buildId, b.artifact_path AS artifactPath,
              g.published_release_id AS releaseId, CASE WHEN s.id IS NOT NULL THEN live.id END AS releaseBuildId,
              br.head_rev AS designRev, s.head_rev AS releaseDesignRev
       FROM games g
       LEFT JOIN branches br ON br.game_id = g.id AND br.name = 'main'
       LEFT JOIN builds b ON b.id = br.latest_build_id AND b.game_id = g.id AND b.branch_id = br.id
         AND b.status = 'tested' AND b.artifact = 'present'
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
       LEFT JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id
       LEFT JOIN builds live ON live.id = r.build_id AND live.game_id = g.id
         AND live.status = 'tested' AND live.artifact = 'present'
         AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || live.id AND m.value = 'failed')
       LEFT JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = g.id
         AND s.build_id = live.id AND s.branch_id = live.branch_id
       WHERE g.delisted_at IS NULL ORDER BY g.id`,
    )
    .all(releaseCheckPrefix, releaseCheckPrefix);
  const games = await Promise.all(
    rows.map(async ({ artifactPath, ...row }): Promise<Omit<Row, 'artifactPath'> & { status: Status }> => {
      if (!row.buildId || !artifactPath)
        return { ...row, status: row.releaseId ? 'unexpected_release' : 'no_playable_build' };
      if (!(await artifactAvailable(deps, row.gameId, row.buildId, artifactPath)))
        return { ...row, status: 'unavailable_artifact' };
      const sameRelease = row.buildId === row.releaseBuildId && row.designRev === row.releaseDesignRev;
      return { ...row, status: sameRelease ? 'ready' : 'needs_backfill' };
    }),
  );
  return { ready: games.every(({ status }) => status === 'ready' || status === 'no_playable_build'), games };
}

export async function backfillReleases(deps: AppDeps, runtime: ReleaseRuntime) {
  if (deps.config.artifactReleaseGate || deps.config.gameReleaseCheck)
    throw new ReleaseError('backfill_requires_legacy_serving', 409);
  const prior = await inspectReleaseBackfill(deps);
  const errors = new Map<string, string>();
  for (const game of prior.games) {
    if (game.status !== 'needs_backfill' || !game.buildId) continue;
    try {
      await publish(deps, runtime, {
        gameId: game.gameId,
        buildId: game.buildId,
        actor: releaseCheckActor,
        mode: 'backfill',
        expectedReleaseId: game.releaseId,
      });
    } catch (error) {
      errors.set(game.gameId, error instanceof ReleaseError ? error.code : 'release_backfill_failed');
    }
  }
  const inventory = await inspectReleaseBackfill(deps);
  return {
    ready: inventory.ready,
    games: inventory.games.map((game) => {
      const error = errors.get(game.gameId);
      return error && game.status !== 'ready' ? { ...game, error } : game;
    }),
  };
}
