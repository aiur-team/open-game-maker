import { schema } from '@ogm/db';

import type { AppDeps } from '../../src/app/types.js';
import { ensureMainBranch } from '../../src/design/store.js';

export const scoreFixtureBuild = { gameId: 'g_scores_system', buildId: 'build_scores_system' };

export function registerScoreFixture(deps: AppDeps, userId: string, artifactPath: string) {
  const { db, sqlite, config } = deps;
  const { gameId, buildId } = scoreFixtureBuild;
  const branchId = 'b_scores_system';
  const releaseId = 'rel_scores_system';
  const snapshotId = 'snap_scores_system';
  const createdAt = new Date().toISOString();
  config.artifactReleaseGate = true;

  db.insert(schema.games)
    .values({
      id: gameId,
      title: 'Score Fixture',
      ownerId: userId,
      slug: 'score-fixture',
      visibility: 'listed',
      repoVisibility: 'private',
      releaseState: 'released',
      createdAt,
    })
    .run();
  ensureMainBranch(sqlite, gameId, { id: branchId });
  db.insert(schema.builds)
    .values({
      id: buildId,
      gameId,
      branchId,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 0,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      createdAt,
      artifactPath,
    })
    .run();
  sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(buildId, branchId);
  db.insert(schema.overrideSnapshots)
    .values({
      id: snapshotId,
      gameId,
      branchId,
      buildId,
      headRev: 0,
      sha256: 'a'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt,
    })
    .run();
  db.insert(schema.releases)
    .values({
      id: releaseId,
      gameId,
      seq: 1,
      version: '1.0.0',
      buildId,
      snapshotId,
      gitTag: 'fixture/v1.0.0',
      kind: 'publish',
      changelogJson: '{}',
      publishedBy: userId,
      publishedAt: createdAt,
    })
    .run();
  sqlite.prepare('UPDATE games SET published_release_id = ? WHERE id = ?').run(releaseId, gameId);

  const scores = sqlite.prepare<[string], { value: number; run_json: string | null }>(
    'SELECT value, run_json FROM game_scores WHERE game_id = ? ORDER BY value',
  );
  return () =>
    scores.all(gameId).map(({ value, run_json }) => ({
      value,
      run: run_json ? (JSON.parse(run_json) as unknown) : null,
    }));
}
