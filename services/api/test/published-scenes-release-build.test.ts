import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SceneHead } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { inspectGrant } from '../src/artifacts/grants.js';
import { ensureMainBranch } from '../src/design/store.js';
import { ids } from './budget/fixture.js';
import { makeApp } from './helpers.js';
import { checkout, cleanupSceneRoots, setup } from './scenes-fixture.js';

afterEach(cleanupSceneRoots);

const now = '2026-11-01T00:00:00.000Z';

/* A publish that fails after its build step leaves main pointing at a tested build nobody released, while the play
 * shell keeps framing the release. With the release gate off, the scene routes compared the framed build against
 * main's and refused every player with 404 (Blobs on iPhone, #3485). */
function setupFailedPublish() {
  const { root, game } = checkout();
  const deps = setup(root);
  const head = JSON.parse(readFileSync(join(game, 'scenes', 'goblin-cave.scene.json'), 'utf8')) as SceneHead;
  deps.config.artifactReleaseGate = false;
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  ensureMainBranch(deps.sqlite, ids.game, { id: 'branch-1', now: new Date(now) });
  for (const id of ['released', 'unreleased', 'other']) {
    deps.db
      .insert(schema.builds)
      .values({
        id,
        gameId: ids.game,
        branchId: 'branch-1',
        gitSha: 'a'.repeat(40),
        sdkVersion: '1',
        saveSchemaVersion: 1,
        achievementCatalogHash: 'b'.repeat(64),
        status: 'tested',
        artifact: 'present',
        artifactPath: id,
        createdAt: now,
      })
      .run();
    const dist = join(deps.config.gamesRoot, ids.game, id);
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, '.complete'), 'complete');
    writeFileSync(join(dist, 'scene-pool.v1.json'), JSON.stringify({ version: 1, scenes: [head] }));
  }
  deps.db.update(schema.branches).set({ latestBuildId: 'unreleased' }).run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snap-1',
      gameId: ids.game,
      branchId: 'branch-1',
      buildId: 'released',
      headRev: 1,
      sha256: 'c'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'rel-1',
      gameId: ids.game,
      seq: 1,
      version: '1.0.0',
      buildId: 'released',
      snapshotId: 'snap-1',
      gitTag: 'dusk-helm/v1.0.0',
      kind: 'publish',
      predecessorReleaseId: null,
      changelogJson: '{}',
      publishedBy: ids.creator,
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'rel-1' }).where(eq(schema.games.id, ids.game)).run();
  /* A grant is bound to a real session, as the play shell's is. */
  const created = new Date(now);
  deps.db
    .insert(schema.user)
    .values({
      id: ids.other,
      email: `${ids.other}@example.test`,
      name: 'Player',
      emailVerified: true,
      createdAt: created,
      updatedAt: created,
    })
    .run();
  deps.db
    .insert(schema.session)
    .values({
      id: 'player-session',
      userId: ids.other,
      token: 'player-token',
      expiresAt: new Date(Date.now() + 3_600_000),
      createdAt: created,
      updatedAt: created,
    })
    .run();
  deps.registry.principalResolvers.unshift(async (c) =>
    c.req.header('authorization') === 'Bearer player-token'
      ? { kind: 'user', userId: ids.other, displayName: 'Player', platformRole: 'none', capability: 'player' }
      : null,
  );
  return { deps, head };
}

describe('player scene routes after a failed publish', () => {
  it('serve scenes and provenance for the released build, and refuse any other build, main’s included', async () => {
    const { deps, head } = setupFailedPublish();
    const ref = { scene: head.doc.scene, rev: head.rev, hash: sha256Canonical(head.doc) };
    const { app } = await makeApp(deps);
    const player = { authorization: 'Bearer player-token' };
    const base = `/api/v1/games/${ids.game}`;

    const access = await app.request(`${base}/scene-access?build=released`, { headers: player });
    expect(access.status).toBe(200);
    const { grant } = (await access.json()) as { grant: string };
    expect(await inspectGrant(deps, grant, ids.game, 'released')).toMatchObject({ allowed: true, kind: 'player' });

    const scenes = await app.request(`${base}/scenes?build=released`, { headers: player });
    expect(scenes.status).toBe(200);
    expect(await scenes.json()).toMatchObject({ scenes: [ref], grant: expect.any(String) });

    const read = await app.request(`${base}/scenes/${ref.scene}?build=released&rev=${ref.rev}&hash=${ref.hash}`, {
      headers: player,
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ head, grant: expect.any(String) });

    for (const build of ['unreleased', 'other']) {
      expect((await app.request(`${base}/scene-access?build=${build}`, { headers: player })).status).toBe(404);
      expect((await app.request(`${base}/scenes?build=${build}`, { headers: player })).status).toBe(404);
      expect((await app.request(`${base}/builds/${build}/provenance`, { headers: player })).status).toBe(404);
    }
    /* `gm design parity` reads the framed build's provenance the same way. */
    expect((await app.request(`${base}/builds/released/provenance`, { headers: player })).status).toBe(200);
  }, 60_000);
});
