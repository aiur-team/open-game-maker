import 'fake-indexeddb/auto';
import { openDB } from 'idb';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { Outbox } from './outbox.js';

const databases: string[] = [];
const databaseName = () => {
  const name = `ogm-saves-test-${crypto.randomUUID()}`;
  databases.push(name);
  return name;
};

afterEach(async () => {
  await Promise.all(databases.splice(0).map((name) => Outbox.deleteDatabase(name)));
});

describe('save outbox', () => {
  it('indexes previously scoped queued saves when upgrading the database', async () => {
    const name = databaseName();
    const previous = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('pending', { keyPath: 'key' });
        db.createObjectStore('copies', { keyPath: 'key' });
      },
    });
    await previous.put('pending', {
      key: 'saved',
      userId: 'u1',
      gameId: 'g1',
      slotId: 'auto',
      headers: { 'x-save-branch': 'main' },
      body: new Uint8Array([1]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
    });
    previous.close();
    const outbox = await Outbox.open(name);
    expect((await outbox.pending({ userId: 'u1', gameId: 'g1', branchId: 'main' })).map((entry) => entry.key)).toEqual([
      'saved',
    ]);
    outbox.close();
  });
  it('exposes old unattributed saves for explicit recovery without assigning an account', async () => {
    const name = databaseName();
    const previous = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore('pending', { keyPath: 'key' });
        db.createObjectStore('copies', { keyPath: 'key' });
      },
    });
    await previous.put('pending', {
      key: 'old',
      gameId: 'g1',
      slotId: 'auto',
      headers: {},
      body: new Uint8Array([1, 2]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
    });
    previous.close();
    const outbox = await Outbox.open(name);
    expect(await outbox.pending({ userId: 'u1', gameId: 'g1', branchId: 'main' })).toEqual([]);
    const legacy = await outbox.legacyRecords();
    outbox.close();
    expect(legacy.map((entry) => entry.key)).toEqual(['old']);
    expect(Array.from(legacy[0]!.body)).toEqual([1, 2]);
  });
  it('reads the requested account and branch and looks up dependent uploads by key', async () => {
    const name = databaseName();
    const outbox = await Outbox.open(name);
    const base = {
      userId: 'u1',
      gameId: 'g1',
      branchId: 'main',
      slotId: 'auto' as const,
      body: new Uint8Array([1]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
      headers: { 'x-save-branch': 'main' },
    };
    await outbox.enqueue({ ...base, key: 'first' });
    await outbox.enqueue({ ...base, key: 'second', predecessorKey: 'first' });
    await outbox.enqueue({ ...base, key: 'other', userId: 'u2' });
    expect((await outbox.pending({ userId: 'u1', gameId: 'g1', branchId: 'main' })).map((entry) => entry.key)).toEqual([
      'first',
      'second',
    ]);
    expect((await outbox.successors('first')).map((entry) => entry.key)).toEqual(['second']);
    expect((await outbox.getPending('second'))?.predecessorKey).toBe('first');
    outbox.close();
  });
});

describe('save outbox', () => {
  it('rolls back successor rebasing if acknowledgement cannot delete its predecessor', async () => {
    const outbox = await Outbox.open(databaseName());
    const base = {
      userId: 'u1',
      gameId: 'g1',
      branchId: 'main',
      tabId: 'tab1',
      slotId: 'auto' as const,
      body: new Uint8Array([1]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
      headers: { 'if-match': '0' },
    };
    const first = { ...base, key: 'first' };
    await outbox.enqueue(first);
    await outbox.enqueue({ ...base, key: 'second', predecessorKey: 'first' });
    const original = IDBObjectStore.prototype.delete;
    const failure = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (key === 'first') throw new Error('simulated storage failure');
      return original.call(this, key);
    });
    await expect(outbox.acknowledge(first, 1)).rejects.toThrow('simulated storage failure');
    failure.mockRestore();
    expect(await outbox.getPending('first')).toBeDefined();
    expect(await outbox.getPending('second')).toMatchObject({ predecessorKey: 'first', headers: { 'if-match': '0' } });
    expect(await outbox.localCopies()).toEqual([]);
    outbox.close();
  });
  it('retains a coalesced snapshot if storing its replacement throws synchronously', async () => {
    const outbox = await Outbox.open(databaseName());
    const scope = { userId: 'u1', gameId: 'g1', branchId: 'main' };
    const base = {
      ...scope,
      writerId: 'writer',
      slotId: 'auto' as const,
      body: new Uint8Array([1]),
      attempts: 0,
      nextAttemptAt: 0,
      headers: { 'if-match': '0', 'x-save-reason': 'checkpoint', 'x-save-schema': '1', 'x-save-build': 'build' },
    };
    await outbox.enqueue({ ...base, key: 'first', createdAt: 1 });
    await outbox.enqueue({ ...base, key: 'second', predecessorKey: 'first', createdAt: 2 });
    const original = IDBObjectStore.prototype.put;
    const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value,
      key,
    ) {
      if (value.key === 'replacement') throw new Error('simulated storage failure');
      return original.call(this, value, key);
    });
    await expect(
      outbox.queue({ ...base, key: 'replacement', createdAt: 3 }, scope, undefined, new Set(), new Set(), true),
    ).rejects.toThrow('simulated storage failure');
    failure.mockRestore();
    expect((await outbox.pending(scope)).map((entry) => entry.key)).toEqual(['first', 'second']);
    outbox.close();
  });
});

describe('save outbox', () => {
  it('rebases a queued migration source to the acknowledged offline predecessor', async () => {
    const outbox = await Outbox.open(databaseName());
    const base = {
      userId: 'u1',
      gameId: 'g1',
      branchId: 'main',
      tabId: 'tab1',
      slotId: 'auto' as const,
      body: new Uint8Array([1]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
      headers: { 'if-match': '0' },
    };
    const first = { ...base, key: 'first' };
    await outbox.enqueue(first);
    await outbox.enqueue({
      ...base,
      key: 'migration',
      predecessorKey: 'first',
      headers: { 'if-match': '0', 'x-save-reason': 'migration' },
    });
    await outbox.acknowledge(first, 1);
    expect(await outbox.getPending('migration')).toMatchObject({
      headers: { 'if-match': '1', 'x-save-migrated-from': '1' },
    });
    outbox.close();
  });
  it('persists pending uploads across a simulated reload', async () => {
    const name = databaseName();
    const first = await Outbox.open(name);
    await first.enqueue({
      key: 'device:1',
      userId: 'user',
      gameId: 'game',
      slotId: 'auto',
      headers: { test: 'header' },
      body: new Uint8Array([1, 2, 3]),
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 1,
    });
    first.close();

    const reloaded = await Outbox.open(name);
    const pending = await reloaded.pending();
    reloaded.close();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ key: 'device:1' });
    expect(Array.from(pending[0]?.body ?? [])).toEqual([1, 2, 3]);
  });
});
