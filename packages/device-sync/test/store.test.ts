import { expect, it } from 'vitest';

import {
  chainHash,
  createDeviceIdentity,
  DeviceStore,
  loadDeviceIdentity,
  readJsonl,
  SaveTooLarge,
  verifyRecord,
} from '../src/device.js';
import { makeMemory, makeStore } from './fixture.js';

it('keeps the seeded identity stable and recovers when the first device metadata write was interrupted', () => {
  const platform = makeMemory();
  platform.fs.mkdirp('/OGM/data');
  platform.fs.writeAtomic('/OGM/data/device.key', 'A'.repeat(43));
  const device = createDeviceIdentity(platform, 'ogm-miyoo/0.3.0');
  expect(device.deviceId).toMatch(/^dev_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  expect(platform.fs.readText('/OGM/data/device.key')).toBe('A'.repeat(43));
  expect(loadDeviceIdentity(platform)?.publicKey).toBe(device.publicKey);
  const updated = createDeviceIdentity(platform, 'ogm-miyoo/0.4.0');
  expect(updated.runtime).toBe('ogm-miyoo/0.4.0');
  expect(updated.deviceId).toBe(device.deviceId);
  platform.fs.remove('/OGM/data/device.key');
  expect(() => createDeviceIdentity(platform)).toThrow('missing its signing seed');
});

it('creates identity after the Player writes settings but still protects existing game data', () => {
  const platform = makeMemory();
  const settings = '/OGM/data/player-settings.json';
  platform.fs.mkdirp('/OGM/data');
  platform.fs.writeAtomic(settings, '{"volume":0.5}');

  const identity = createDeviceIdentity(platform);
  expect(loadDeviceIdentity(platform)?.deviceId).toBe(identity.deviceId);
  expect(platform.fs.readText(settings)).toBe('{"volume":0.5}');

  platform.fs.mkdirp('/OGM/data/g_00000000000000000000000001');
  platform.fs.remove('/OGM/data/device.json');
  expect(() => createDeviceIdentity(platform)).toThrow('Device data exists without its identity');
});

it('chains signed local scores and repairs a torn final line before appending', () => {
  const { store, platform, scope, scorePath } = makeStore();
  const first = store.appendScore({ ...scope, board: 'high', value: 10 });
  const original = platform.fs.readText(scorePath)!;
  platform.fs.appendText(scorePath, '{"v":1,"type":"sco');
  const second = store.appendScore({ ...scope, board: 'high', value: 11 });
  const repaired = platform.fs.readText(scorePath)!;
  expect(repaired.slice(0, original.length)).toBe(original);
  expect(readJsonl(repaired)).toMatchObject({ records: [first, second], tornTail: false });
  expect(first).toMatchObject({ seq: 1, prev: '', clock: 'untrusted' });
  expect(second).toMatchObject({ seq: 2, prev: chainHash(first) });
  expect(verifyRecord(second, store.identity.signer.publicKey)).toBe(true);
  const restarted = DeviceStore.open(platform);
  expect(restarted.appendScore({ ...scope, board: 'high', value: 12 }).seq).toBe(17);
});

it('falls back to an authenticated save backup and preserves it while repairing the primary', () => {
  const { store, platform, scope, savePath } = makeStore();
  const input = { ...scope, slot: 'auto', reason: 'pause', baseRevision: 7, saveSchemaVersion: 3 } as const;
  const original = store.writeSave({ ...input, data: { level: 1 } });
  const updated = store.writeSave({ ...input, data: { level: 2 } });
  expect(store.readSave(scope.gameId, scope.profileId, 'auto')).toEqual(updated);
  platform.fs.writeAtomic(savePath, '{"invalid":true}');
  expect(store.readSave(scope.gameId, scope.profileId, 'auto')).toEqual(original);
  store.writeSave({ ...input, data: { level: 3 } });
  platform.fs.writeAtomic(savePath, 'truncated');
  expect(store.readSave(scope.gameId, scope.profileId, 'auto')).toEqual(original);
  expect(() => store.writeSave({ ...input, data: '😀'.repeat(17_000) })).toThrow(SaveTooLarge);
  expect(store.readSave(scope.gameId, scope.profileId, 'auto')).toEqual(original);
});

it('combines local and remote bests without ranking by device clock', () => {
  const { store, platform, scope } = makeStore();
  const other = store.addProfile('Sam');
  store.appendScore({ ...scope, board: 'high', value: 100 });
  store.appendScore({ ...scope, board: 'high', value: 300 });
  store.appendScore({ ...scope, board: 'high', value: 400, profileId: other.profileId });
  store.appendScore({ ...scope, board: 'time', value: 9000 });
  store.appendScore({ ...scope, board: 'time', value: 8000 });
  platform.fs.writeAtomic(
    '/OGM/data/remote.json',
    JSON.stringify({
      v: 1,
      syncedThrough: 5,
      bests: [{ gameId: scope.gameId, board: 'high', value: 500, player: 'Player 1', profileId: scope.profileId }],
    }),
  );
  expect(store.bests(scope.gameId, 'high', 'desc')).toBe(500);
  expect(store.bests(scope.gameId, 'time', 'asc')).toBe(8000);
  expect(store.top(scope.gameId, 'high', { order: 'desc' })).toMatchObject([
    { value: 500, source: 'web' },
    { value: 400, source: 'device' },
  ]);
});

it('reads the last known server revision for the exact game, profile, and save slot', () => {
  const { store, platform, scope } = makeStore();
  expect(store.remoteSaveHead(scope.gameId, scope.profileId, 'auto')).toBe(0);
  platform.fs.writeAtomic(
    '/OGM/data/remote.json',
    JSON.stringify({
      v: 1,
      syncedThrough: 4,
      saves: [
        { gameId: 'g-other', profileId: scope.profileId, slotId: 'auto', headRevision: 1 },
        { gameId: scope.gameId, profileId: 'other-profile', slotId: 'auto', headRevision: 2 },
        { gameId: scope.gameId, profileId: scope.profileId, slotId: '1', headRevision: 3 },
        { gameId: scope.gameId, profileId: scope.profileId, slotId: 'auto', headRevision: 4 },
        { gameId: scope.gameId, profileId: scope.profileId, slotId: '2', headRevision: -1 },
      ],
    }),
  );
  expect(store.remoteSaveHead(scope.gameId, scope.profileId, 'auto')).toBe(4);
  expect(store.remoteSaveHead(scope.gameId, scope.profileId, '1')).toBe(3);
  expect(store.remoteSaveHead(scope.gameId, scope.profileId, '2')).toBe(0);
});
