import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { openDB } from 'idb';

import { SaveClient } from './client.js';
import { gzipJson } from './codec.js';
import { Outbox } from './outbox.js';

const scope = { userId: 'player', gameId: 'game', branchId: 'main' };
const intended = { saveSchemaVersion: 1, data: { level: 6 } };
const connections: Array<{ name: string; outbox: Outbox }> = [];

async function openClient(name = `recovery-${crypto.randomUUID()}`, userId = scope.userId) {
  const outbox = await Outbox.open(name);
  connections.push({ name, outbox });
  const client = new SaveClient({
    ...scope,
    userId,
    outbox,
    deviceId: 'device',
    buildId: 'build',
    tabId: 'tab',
    baseUrl: '/api/v1',
  });
  return { client, outbox, name };
}

afterEach(async () => {
  for (const { outbox } of connections) outbox.close();
  await Promise.all(connections.splice(0).map(({ name }) => Outbox.deleteDatabase(name)));
});

it('stores a scoped recovery copy without making it a startup save or a pending upload', async () => {
  const { client, outbox, name } = await openClient();
  await client.keepRecoveryCopy('auto', intended, { key: 'copy', createdAt: 12 });
  expect(await outbox.pending(scope)).toEqual([]);
  expect(await client.loadLocal('auto')).toBeUndefined();
  expect((await client.loadLocal('auto', 'copy'))?.save).toEqual(intended);
  expect(await client.recoveryCopies('auto')).toEqual([
    { key: 'copy', createdAt: 12, saveSchemaVersion: 1, conflict: false },
  ]);
  const { client: anotherAccount } = await openClient(name, 'another-player');
  expect(await anotherAccount.recoveryCopies('auto')).toEqual([]);
  await expect(anotherAccount.loadLocal('auto', 'copy')).rejects.toThrow('local copy not found');
  await expect(anotherAccount.discardConflict('copy')).rejects.toThrow('local copy not found');
});

it('reads a listed copy for its own account only, and leaves the save state as it is', async () => {
  const { client, outbox, name } = await openClient();
  await outbox.keepLocalCopy({
    ...scope,
    slotId: 'auto',
    key: 'conflict',
    createdAt: 12,
    label: '',
    headers: { 'x-save-user': scope.userId, 'x-save-branch': scope.branchId, 'x-save-schema': '1', 'if-match': '1' },
    body: await gzipJson(intended),
  });
  const before = client.state('auto');
  expect(await client.readRecoveryCopy('auto', 'conflict')).toEqual(intended);
  expect(client.state('auto')).toBe(before);
  await expect(client.readRecoveryCopy('1', 'conflict')).rejects.toThrow('local copy not found');
  const { client: anotherAccount } = await openClient(name, 'another-player');
  await expect(anotherAccount.readRecoveryCopy('auto', 'conflict')).rejects.toThrow('local copy not found');
});

it('honors the cloud choice on reopen and retains the superseded local conflict', async () => {
  const { client, outbox, name } = await openClient();
  await outbox.keepLocalCopy({
    ...scope,
    slotId: 'auto',
    key: 'local-conflict',
    createdAt: 12,
    label: '',
    headers: { 'x-save-user': scope.userId, 'x-save-branch': scope.branchId, 'x-save-schema': '1', 'if-match': '1' },
    body: await gzipJson(intended),
  });
  await outbox.enqueue({
    ...scope,
    slotId: 'auto',
    key: 'queued',
    createdAt: 14,
    attempts: 0,
    nextAttemptAt: 0,
    headers: { 'x-save-user': scope.userId, 'x-save-branch': scope.branchId, 'x-save-schema': '1', 'if-match': '1' },
    body: await gzipJson(intended),
  });
  expect((await client.loadLocal('auto'))?.state).toBe('conflict');
  const cloud = { saveSchemaVersion: 1, data: { level: 10 } };
  await expect(client.acceptRecoveryCloud('auto', cloud, 2)).resolves.toBe(true);
  const { client: reopened } = await openClient(name);
  expect(await reopened.loadLocal('auto')).toEqual({ state: 'cached', save: cloud, headRevision: 2 });
  expect((await reopened.loadLocal('auto', 'local-conflict'))?.save).toEqual(intended);
  expect((await reopened.loadLocal('auto', 'queued:recovery'))?.save).toEqual(intended);
  expect(await outbox.pending(scope)).toEqual([]);
  expect(await reopened.conflictCopies('auto')).toEqual([]);
});

it('keeps the saves that wait behind a conflict as copies to choose from', async () => {
  const { client, outbox } = await openClient();
  // The first one still names the version it knew, the second one names the newest in the cloud.
  for (const [key, level, revision] of [
    ['older', 6, 1],
    ['newest', 7, 2],
  ] as const)
    await outbox.enqueue({
      ...scope,
      slotId: 'auto',
      key,
      createdAt: level,
      attempts: 0,
      nextAttemptAt: 0,
      headers: {
        'x-save-user': scope.userId,
        'x-save-branch': scope.branchId,
        'x-save-schema': '1',
        'if-match': String(revision),
      },
      body: await gzipJson({ saveSchemaVersion: 1, data: { level } }),
    });
  await client.keepWaiting('auto');
  expect(await client.recoveryCopies('auto')).toEqual([]);

  await client.keepRecoveryCopy('auto', intended, { key: 'copy', createdAt: 5 });
  await outbox.keepLocalCopy({ ...(await outbox.localCopies(scope))[0]!, key: 'refused', kind: undefined });
  expect((await client.loadLocal('auto'))?.state).toBe('conflict');
  await client.keepWaiting('auto');
  expect((await client.recoveryCopies('auto')).map(({ key, conflict }) => [key, conflict])).toEqual(
    expect.arrayContaining([
      ['copy', false],
      ['refused', true],
      ['older:conflict', true],
      ['newest:conflict', true],
    ]),
  );
  expect((await client.loadLocal('auto', 'newest:conflict'))?.save.data).toEqual({ level: 7 });
  await expect(client.acceptRecoveryCloud('auto', { saveSchemaVersion: 1, data: { level: 10 } }, 2)).resolves.toBe(
    true,
  );
  expect((await client.recoveryCopies('auto')).map(({ conflict }) => conflict)).toEqual([false, false, false, false]);
});

it('rolls back cloud selection if a pending copy cannot be preserved', async () => {
  const { client, outbox } = await openClient();
  const body = await gzipJson(intended);
  const headers = {
    'x-save-user': scope.userId,
    'x-save-branch': scope.branchId,
    'x-save-schema': '1',
    'if-match': '1',
  };
  await outbox.enqueue({
    ...scope,
    key: 'pending',
    slotId: 'auto',
    body,
    headers,
    createdAt: 1,
    attempts: 0,
    nextAttemptAt: 0,
  });
  await outbox.keepLocalCopy({
    ...scope,
    key: 'pending:recovery',
    slotId: 'auto',
    kind: 'recovery',
    body,
    headers,
    createdAt: 1,
    label: '',
  });
  await expect(client.acceptRecoveryCloud('auto', intended, 2)).rejects.toMatchObject({ name: 'ConstraintError' });
  expect((await outbox.pending(scope)).map(({ key }) => key)).toEqual(['pending']);
  expect((await outbox.localCopies(scope)).map(({ key }) => key)).toEqual(['pending:recovery']);
});

it('leaves an unknown-account legacy record unassigned until one account explicitly adds it', async () => {
  const name = `recovery-${crypto.randomUUID()}`;
  const previous = await openDB(name, 1, {
    upgrade(db) {
      db.createObjectStore('pending', { keyPath: 'key' });
      db.createObjectStore('copies', { keyPath: 'key' });
    },
  });
  await previous.put('pending', {
    gameId: scope.gameId,
    key: 'legacy',
    slotId: 'auto',
    createdAt: 12,
    body: await gzipJson(intended),
    headers: {},
  });
  previous.close();
  const { client, outbox } = await openClient(name);
  const { client: other } = await openClient(name, 'other-player');
  expect(await client.legacyCopies('auto')).toHaveLength(1);
  expect(await client.recoveryCopies('auto')).toEqual([]);
  expect(await client.readLegacyCopy('auto', 'legacy')).toEqual(intended);
  await client.keepRecoveryCopy('auto', intended, { key: 'claimed', legacyKey: 'legacy' });
  await expect(other.keepRecoveryCopy('auto', intended, { legacyKey: 'legacy' })).rejects.toThrow('older save changed');
  expect(await other.legacyCopies('auto')).toEqual([]);
  expect(await other.recoveryCopies('auto')).toEqual([]);
  expect((await client.loadLocal('auto', 'claimed'))?.save).toEqual(intended);
  expect(await outbox.pending(scope)).toEqual([]);
});

it('lists recovery metadata without fetching scoped users’ save bodies or bulk-reading the stores', async () => {
  const { client, outbox, name } = await openClient();
  await client.keepRecoveryCopy('auto', intended, { key: 'mine' });
  const body = await gzipJson(intended);
  const database = await openDB(name);
  await database.put('pending', {
    ...scope,
    userId: 'other',
    key: 'other-account',
    slotId: 'auto',
    createdAt: 1,
    body,
  });
  await database.put('copies', { gameId: scope.gameId, key: 'legacy', slotId: 'auto', createdAt: 2, body });
  database.close();
  const all = vi.spyOn(IDBObjectStore.prototype, 'getAll');
  const indexedAll = vi.spyOn(IDBIndex.prototype, 'getAll');
  const read = vi.spyOn(IDBObjectStore.prototype, 'get');
  try {
    expect(await client.legacyCopies('auto')).toEqual([{ key: 'legacy', createdAt: 2 }]);
    expect(read.mock.calls.map(([key]) => key)).toEqual(['legacy']);
    expect(await client.recoveryCopies('auto')).toEqual([
      expect.objectContaining({ key: 'mine', saveSchemaVersion: 1, conflict: false }),
    ]);
    expect(all).not.toHaveBeenCalled();
    expect(indexedAll).not.toHaveBeenCalled();
  } finally {
    all.mockRestore();
    indexedAll.mockRestore();
    read.mockRestore();
  }
  expect(await client.readLegacyCopy('auto', 'legacy')).toEqual(intended);
  await expect(client.readLegacyCopy('auto', 'other-account')).rejects.toThrow('older save not found');
  outbox.close();
});
