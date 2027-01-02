import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FsCdnTarget } from '@ogm/asset-cdn';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../src/app/types.js';
import { uploadBuildObjects } from '../src/builds/publish-failure.js';
import { ensureMainBranch } from '../src/design/store.js';

const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const buildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';

export const frameRuntime = () =>
  readFileSync(new URL('../../../packages/host/dist/frame-runtime.bundle.js', import.meta.url), 'utf8');

/** Put what publish uploads for the build into the `store` folder, and give the API the games Worker's secret (#3324). */
export async function uploadBrowserSystemBuild(deps: AppDeps, store: string, playTokenSecret: string) {
  deps.config.playTokenSecret = playTokenSecret;
  const upload = { ...deps, assetCdn: new FsCdnTarget(store), frameRuntimeSource: frameRuntime() };
  await uploadBuildObjects(upload, join(deps.config.gamesRoot, gameId, buildId), gameId, buildId);
}

/** Gives back what puts a newer version out. */
export function publishBrowserSystemBuild(deps: AppDeps, owner: string) {
  const branch = ensureMainBranch(deps.sqlite, gameId);
  const publishedAt = new Date().toISOString();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snapshot-system-test',
      gameId,
      branchId: branch.id,
      buildId,
      headRev: 0,
      sha256: sha256Canonical({ entries: {}, entityOps: {} }),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: publishedAt,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'release_01BX5ZZKBKACTAV9WEVGEMMVS0',
      gameId,
      seq: 1,
      version: '1.0.0',
      buildId,
      snapshotId: 'snapshot-system-test',
      gitTag: 'system-test',
      kind: 'publish',
      changelogJson: '{"summary":"Updates","items":[]}',
      publishedBy: owner,
      publishedAt,
    })
    .run();
  deps.sqlite
    .prepare('UPDATE games SET published_release_id = ? WHERE id = ?')
    .run('release_01BX5ZZKBKACTAV9WEVGEMMVS0', gameId);
  return () => replaceBrowserSystemBuild(deps);
}

/** A newer version comes out and replaces the published one. Gives back a way to undo that. */
function replaceBrowserSystemBuild(deps: AppDeps): () => void {
  const { db } = deps;
  const live = (id: string) => void db.update(schema.games).set({ publishedReleaseId: id }).run();
  const release = db.select().from(schema.releases).where(eq(schema.releases.buildId, buildId)).get()!;
  const build = db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get()!;
  const snapshot = db.select().from(schema.overrideSnapshots).all()[0]!;
  const next = { build: 'build_01BX5ZZKBKACTAV9WEVGEMMVS1', release: 'release_01BX5ZZKBKACTAV9WEVGEMMVS2' };
  const newer = { buildId: next.build, snapshotId: 'snapshot-newer', predecessorReleaseId: release.id };
  const at = new Date().toISOString();
  db.insert(schema.builds)
    .values({ ...build, id: next.build, createdAt: at })
    .onConflictDoNothing()
    .run();
  db.insert(schema.overrideSnapshots)
    .values({ ...snapshot, id: newer.snapshotId, buildId: next.build })
    .onConflictDoNothing()
    .run();
  db.insert(schema.releases)
    .values({ ...release, ...newer, id: next.release, seq: 2, version: '1.0.1', gitTag: 'newer', publishedAt: at })
    .onConflictDoNothing()
    .run();
  live(next.release);
  return () => live(release.id);
}
