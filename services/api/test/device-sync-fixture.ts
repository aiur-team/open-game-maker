import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DeviceStore, signRecord } from '@gm/device-sync/device';
import { nodePlatform } from '@gm/device-sync/node';
import type { SaveRecord, ScoreRecord, SyncHeader } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { claimDevice, mintClaimToken } from '../src/devices/pairing.js';
import { findDevice } from '../src/devices/store.js';
import { installUsers, seedAccounts, type TestUser } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

export const syncAt = new Date('2026-12-12T13:00:00.000Z');
export const otherGame = 'g-other-handheld-game';
export const owner: TestUser = {
  kind: 'user',
  userId: ids.user,
  displayName: 'Owner',
  email: 'device-owner@example.test',
  platformRole: 'none',
  capability: 'creator',
};
export const other: TestUser = {
  ...owner,
  userId: 'second-device-user',
  displayName: 'Other',
  email: 'second-device-user@example.test',
};

export function deviceSyncFixture() {
  const { deps, source } = setup();
  seedAccounts(deps, [owner, other]);
  installUsers(deps, [owner, other]);
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).run();
  deps.db
    .insert(schema.games)
    .values({
      id: otherGame,
      ownerId: other.userId,
      title: 'Other game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: syncAt.toISOString(),
    })
    .run();
  writeFileSync(
    join(buildDir(deps.config.gamesRoot, ids.game, ids.build), 'manifest.json'),
    JSON.stringify({
      id: 'device-score-fixture',
      sdk: '^1.0.0',
      title: 'Castle',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 240 }, fit: 'responsive' },
      view: 'fixed',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      scoreboards: [
        { key: 'high', title: 'High score', order: 'desc', unit: 'points', max: 100_000 },
        { key: 'time', title: 'Fastest time', order: 'asc', unit: 'ms', minRunMs: 1000 },
      ],
    }),
  );

  const platform = nodePlatform(testTempDir('ogm-device-sync-'));
  platform.now = () => syncAt;
  const store = DeviceStore.open(platform, undefined, 'fixture/1');
  const { deviceId, publicKey, signer } = store.identity;
  const { claimToken } = mintClaimToken(deps, { userId: owner.userId, gameIds: [ids.game] }, syncAt.getTime());
  const credential = claimDevice(
    deps,
    { deviceId, publicKey, claimToken, kind: 'miyoo', name: 'Fixture handheld' },
    syncAt.getTime(),
  );
  const device = findDevice(deps.db, deviceId)!;

  const fields = (seq: number) => ({
    v: 1 as const,
    id: `${deviceId}:${seq}`,
    device: deviceId,
    seq,
    game: ids.game,
    build: ids.build,
    profile: store.profiles()[0]!.profileId,
    at: syncAt.toISOString(),
    clock: 'untrusted' as const,
  });
  const score = (seq: number, changes: Partial<ScoreRecord> = {}): ScoreRecord =>
    signRecord(
      {
        ...fields(seq),
        type: 'score' as const,
        board: 'high',
        player: 'Player',
        value: 100,
        prev: '',
        ...changes,
      },
      signer,
    );
  const save = (seq: number, baseRevision: number, changes: Partial<SaveRecord> = {}): SaveRecord =>
    signRecord(
      {
        ...fields(seq),
        type: 'save' as const,
        slot: 'auto' as const,
        reason: 'pause' as const,
        saveSchemaVersion: 1,
        baseRevision,
        data: { level: seq },
        ...changes,
      },
      signer,
    );
  const header = (changes: Partial<SyncHeader> = {}): SyncHeader =>
    signRecord(
      {
        v: 1 as const,
        type: 'header' as const,
        device: deviceId,
        publicKey,
        fromSeq: 0,
        toSeq: 2000,
        profiles: store.profiles(),
        runtime: 'fixture/1',
        ...changes,
      },
      signer,
    );

  return { deps, store, platform, credential, device, header, score, save };
}
