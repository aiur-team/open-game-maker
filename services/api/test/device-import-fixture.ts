import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { parseOgmsync } from '@gm/device-sync';
import { schema } from '@ogm/db';

import { createApp } from '../src/app/app.js';
import { ensureMainBranch } from '../src/design/store.js';
import devices, { prefix, setup } from '../src/devices/routes.js';
import { acquirePlayLease } from '../src/saves/lease.js';
import { putSaveRevision } from '../src/saves/store.js';
import { asUser, installUsers, makeDeps, seedAccounts, type TestUser } from './helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'test-import-owner',
  displayName: 'Mia',
  email: 'sd-import-owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
const other: TestUser = { ...owner, userId: 'test-import-other', email: 'sd-import-other@example.test' };
const createdAt = '2026-12-12T12:00:00.000Z';

export function makeDeviceImportFixture() {
  const card = readFileSync(
    new URL('../../../packages/device-sync/test/fixtures/OGM/outbox/example.ogmsync', import.meta.url),
    'utf8',
  );
  const { header, records } = parseOgmsync(card);
  if (!header) throw new Error('Device import test fixture has no header');
  const deps = makeDeps();
  seedAccounts(deps, [owner, other]);
  installUsers(deps, [owner, other]);
  const stamp = 'a'.repeat(64);
  const games = new Map(records.map(({ game, build, release }) => [game, { build, release }]));
  for (const [gameId, { build, release }] of games) {
    if (!release) throw new Error('Device import test fixture has no release');
    const first = gameId.endsWith('1');
    const title = first ? 'Rocket Run' : 'Crystal Caves';
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: owner.userId,
        title,
        visibility: 'listed',
        repoVisibility: 'private',
        releaseState: 'released',
        createdAt,
      })
      .run();
    const branch = ensureMainBranch(deps.sqlite, gameId);
    deps.db
      .insert(schema.builds)
      .values({
        id: build,
        gameId,
        branchId: branch.id,
        gitSha: stamp.slice(0, 40),
        sdkVersion: '1.0.0',
        saveSchemaVersion: 1,
        achievementCatalogHash: stamp,
        status: 'tested',
        artifact: 'present',
        artifactPath: deps.config.gamesRoot,
        createdAt,
      })
      .run();
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: `snapshot-${gameId}`,
        gameId,
        branchId: branch.id,
        buildId: build,
        headRev: 0,
        sha256: stamp,
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: release,
        gameId,
        seq: 1,
        version: '1.0.0',
        buildId: build,
        snapshotId: `snapshot-${gameId}`,
        gitTag: `fixture-${gameId}`,
        kind: 'publish',
        changelogJson: '[]',
        publishedBy: owner.userId,
        publishedAt: createdAt,
      })
      .run();
    deps.db
      .insert(schema.scoreboardDefs)
      .values({
        gameId,
        buildId: build,
        defsJson: JSON.stringify([{ key: 'high', title: 'High score', order: 'desc', unit: 'points' }]),
        registeredAt: createdAt,
      })
      .run();
    if (first) {
      // Mirror the card fixture's remote.json: the first game's cloud save is already at revision 5.
      const now = new Date('2026-01-01T00:00:00.000Z');
      const deviceId = 'fixture-browser';
      acquirePlayLease(deps.sqlite, { userId: owner.userId, gameId, deviceId, tabId: deviceId }, { now });
      for (let revision = 0; revision < 5; revision += 1) {
        putSaveRevision(deps.sqlite, {
          userId: owner.userId,
          gameId,
          slotId: 'auto',
          ifMatch: revision,
          buildId: build,
          branchId: branch.id,
          deviceId,
          clientSeq: revision,
          reason: 'pause',
          saveSchemaVersion: 1,
          now,
          payload: gzipSync(JSON.stringify({ data: { level: revision }, saveSchemaVersion: 1 })),
        });
      }
    }
  }

  const app = createApp(deps);
  setup(deps);
  app.route(prefix, devices);
  return { app, deps, owner, other, authorization: asUser(owner.userId), card, header, records };
}
