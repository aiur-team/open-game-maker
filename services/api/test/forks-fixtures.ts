import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DesignDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { vi } from 'vitest';

import { registerCatalog } from '../src/achievements/catalog.js';
import { asUser, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, now, setup } from './release-fixtures.js';

export const releaseId = 'rel_source';
export const snapshotId = 'snap_source';
export const foldSha = 'c'.repeat(40);
export const commitSha = 'd'.repeat(40);
const assetHash = `sha256:${'e'.repeat(64)}`;
export const definitions = [
  {
    key: 'first-dungeon',
    title: 'Into the Dark',
    description: 'Finish the first dungeon',
    icon: 'assets/dungeon.png',
    hidden: false,
  },
];

export async function world() {
  const context = setup();
  const { deps, runtime } = context;
  deps.db
    .update(schema.games)
    .set({ title: 'Spooky Castle', visibility: 'listed', repoVisibility: 'public' })
    .where(eq(schema.games.id, ids.game))
    .run();
  // A creator's linked GitHub account is irrelevant now: the instance App owns the repository.
  deps.db
    .insert(schema.githubConnections)
    .values({ userId: ids.user, login: 'octocat', installationId: '123', connectedAt: now })
    .run();

  insertBuild(deps, context.source);
  const artifactPath = join(deps.config.gamesRoot, ids.game, ids.build);
  const doc: DesignDoc = {
    ...designDoc(),
    globals: { ...designDoc().globals, 'uploads.cover': assetHash },
  };
  await mkdir(join(artifactPath, 'design'), { recursive: true });
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(doc));
  await writeFile(join(artifactPath, '.complete'), `${now}\n`);
  deps.db.update(schema.builds).set({ artifactPath }).where(eq(schema.builds.id, ids.build)).run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: snapshotId,
      gameId: ids.game,
      branchId: ids.main,
      buildId: ids.build,
      headRev: 0,
      sha256: sha256Canonical({ entries: {}, entityOps: {} }),
      entriesJson: '[]',
      entityOpsJson: '[]',
      foldSha,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: releaseId,
      gameId: ids.game,
      seq: 1,
      version: '1.0.0',
      buildId: ids.build,
      snapshotId,
      gitTag: 'gm/source/v1.0.0',
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: 'First release', items: [] }),
      publishedBy: ids.user,
      publishedAt: now,
    })
    .run();
  registerCatalog(deps.db, ids.game, releaseId, definitions, now);
  registerCatalog(
    deps.db,
    ids.game,
    'rel_later',
    [{ ...definitions[0]!, title: 'Changed after the release' }],
    '2026-11-02T01:00:00.000Z',
  );
  runtime.checkRights = vi.fn(async () => []);
  const { app } = await makeApp(deps);
  return { ...context, app, artifactPath, doc };
}

export async function fork(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  body: { releaseId?: string; visibility?: string; name?: string } = {},
  userId = ids.user,
) {
  return app.request(`/api/v1/games/${ids.game}/fork`, {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId, visibility: 'public', name: 'Spooky fork', ...body }),
  });
}
