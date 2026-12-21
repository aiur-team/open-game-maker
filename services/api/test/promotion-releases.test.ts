import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { like } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from './helpers.js';

const now = '2026-12-20T05:00:00.000Z';
const game = 'g_33210000-0000-4000-8000-000000000001';
const manifestSha = 'd'.repeat(64);

function seedRelease(deps: ReturnType<typeof makeDeps>, seq: number, buildId: string) {
  const main = ensureMainBranch(deps.sqlite, game, { id: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV', now: new Date(now) });
  deps.db
    .insert(schema.builds)
    .values({
      id: buildId,
      gameId: game,
      branchId: main.id,
      gitSha: 'a'.repeat(40),
      sdkVersion: '1.0.0',
      saveSchemaVersion: 1,
      achievementCatalogHash: 'b'.repeat(64),
      status: 'tested',
      artifact: 'present',
      artifactPath: `/artifacts/${buildId}`,
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: `snap_${seq}`,
      gameId: game,
      branchId: main.id,
      buildId,
      headRev: 0,
      sha256: String(seq).repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: `rel_${seq}`,
      gameId: game,
      seq,
      version: `1.${seq}.0`,
      buildId,
      snapshotId: `snap_${seq}`,
      gitTag: `gm/${game}/v1.${seq}.0`,
      kind: 'publish',
      changelogJson: JSON.stringify({ summary: `Update ${seq}`, items: [{ kind: 'fix', text: 'Fixed the door' }] }),
      publishedBy: 'u-owner',
      publishedAt: now,
    })
    .run();
}

it('lists releases newest first with the verified CDN manifest and records the promoted stage', async () => {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: 'u-owner',
      title: 'Promoted',
      visibility: 'listed',
      repoVisibility: 'private',
      githubOwner: 'Owner',
      githubRepo: 'Game',
      createdAt: now,
    })
    .run();
  seedRelease(deps, 1, 'build_1');
  seedRelease(deps, 2, 'build_2');
  // Only build_1 finished its CDN upload and HEAD verify (#3307).
  mkdirSync(join(deps.config.gamesRoot, game, 'build_1'), { recursive: true });
  writeFileSync(join(deps.config.gamesRoot, game, 'build_1', '.ogm-cdn-manifest'), `${manifestSha}.json\n`);
  const { app } = await makeApp(deps);
  const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

  expect((await app.request(`/internal/operator/games/${game}/promotion-releases`)).status).toBe(401);
  const listed = await app.request(`/internal/operator/games/${game}/promotion-releases`, { headers });
  expect(await listed.json()).toEqual({
    gameId: game,
    releases: [
      {
        version: '1.2.0',
        buildId: 'build_2',
        publishedAt: now,
        notes: 'Update 2\n- Fixed the door',
        manifestSha: null,
      },
      { version: '1.1.0', buildId: 'build_1', publishedAt: now, notes: 'Update 1\n- Fixed the door', manifestSha },
    ],
  });

  const recorded = await app.request(`/internal/operator/games/${game}/promotions/promoted`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ticket: 12, version: '1.1.0' }),
  });
  expect(recorded.status).toBe(200);
  expect(
    deps.db
      .select({ key: schema.appMeta.key })
      .from(schema.appMeta)
      .where(like(schema.appMeta.key, 'turnaround:%'))
      .all(),
  ).toEqual([{ key: 'turnaround:owner/game#12:promoted:1.1.0' }]);
});
