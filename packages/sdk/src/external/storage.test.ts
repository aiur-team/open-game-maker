// @vitest-environment node
import { packImportedSave, unpackImportedSave } from '@ogm/contracts/browser';
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createExternalStorage, EXTERNAL_STORAGE_DEFAULT_BYTES, type ExternalStorageConfig } from './storage.js';
import { makeMemfs, storageConfig } from './storage/test-fixture.js';

function request<T>(value: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    value.addEventListener('success', () => resolve(value.result), { once: true });
    value.addEventListener('error', () => reject(value.error), { once: true });
  });
}

function settled(transaction: IDBTransaction) {
  return new Promise<'committed' | 'aborted'>((resolve) => {
    transaction.addEventListener('complete', () => resolve('committed'), { once: true });
    transaction.addEventListener('abort', () => resolve('aborted'), { once: true });
  });
}

const instances: ReturnType<typeof createExternalStorage>[] = [];
function create(config: ExternalStorageConfig = storageConfig) {
  const storage = createExternalStorage(config);
  instances.push(storage);
  return storage;
}
afterEach(() => {
  for (const storage of instances.splice(0)) storage.dispose();
});

const base = { saveSchemaVersion: 1, compatibility: storageConfig.compatibility };
const text = new TextEncoder();

describe('frame-local imported storage', () => {
  it('implements Storage and bounds canonical UTF-8 writes before replacing the previous value', async () => {
    const storage = create({ ...base, localStorage: ['save'], byteLimit: 70 });
    const local = storage.localStorage!;
    local.setItem('save', '42');
    local.scratch = 'volatile';
    expect(local.length).toBe(2);
    expect(local.key(0)).toBe('save');
    expect(local.key(4)).toBeNull();
    expect(local.scratch).toBe('volatile');
    expect(Object.keys(local)).toEqual(['save', 'scratch']);
    expect(() => local.setItem('save', 'あ'.repeat(30))).toThrow(/quota/i);
    expect(local.getItem('save')).toBe('42');
    const snapshot = await storage.capture();
    const other = create({ ...base, localStorage: ['save'] });
    expect(other.localStorage!.getItem('save')).toBeNull();
    await other.restore(snapshot);
    expect(other.localStorage!.getItem('save')).toBe('42');
    expect(other.localStorage!.getItem('scratch')).toBeNull();
    local.removeItem('save');
    expect(local.getItem('save')).toBeNull();
    local.clear();
    expect(local.length).toBe(0);
    expect(other.localStorage!.getItem('save')).toBe('42');
  });

  it('round-trips committed-only data across all three native backends', async () => {
    const first = create();
    first.localStorage!.setItem('save', '42');
    first.localStorage!.setItem('scratch', 'uncaptured');
    const fs = makeMemfs();
    first.attachMemfs(fs);
    fs.writeFile('/home/player/profile.dat', Uint8Array.of(1, 2, 3));
    const db = await request(first.indexedDB!.open('progress', 2));
    const write = db.transaction('players', 'readwrite');
    const committed = settled(write);
    await request(
      write.objectStore('players').put({ level: 7, last: new Date('2026-12-12'), bytes: Uint8Array.of(7) }, 'hero'),
    );
    expect(await committed).toBe('committed');
    const abortedWrite = db.transaction('players', 'readwrite');
    const aborted = settled(abortedWrite);
    const changed = abortedWrite.objectStore('players').put({ level: 99 }, 'hero');
    changed.addEventListener('success', () => abortedWrite.abort(), { once: true });
    expect(first.canCapture()).toBe(false);
    const snapshot = await first.capture();
    expect(await aborted).toBe('aborted');
    expect(first.canCapture()).toBe(true);
    expect((await unpackImportedSave(snapshot.data)).files.map((file) => file.path)).toEqual([
      'local-storage.json',
      'indexeddb.json',
      'memfs/profile.dat',
    ]);
    const second = create();
    await second.restore(snapshot);
    const restoredFs = makeMemfs();
    second.attachMemfs(restoredFs);
    const restoredDb = await request(second.indexedDB!.open('progress', 2));
    expect(second.localStorage!.getItem('save')).toBe('42');
    expect(second.localStorage!.getItem('scratch')).toBeNull();
    expect(restoredFs.readFile('/home/player/profile.dat')).toEqual(Uint8Array.of(1, 2, 3));
    const read = restoredDb.transaction('players').objectStore('players');
    const key = second.indexedDBKeyRange!.only('hero');
    expect(await request(read.get(key))).toEqual({ level: 7, last: new Date('2026-12-12'), bytes: Uint8Array.of(7) });
  });

  it('rejects unsupported IndexedDB keys, structured-clone values and oversized writes without changing a committed record', async () => {
    const storage = create({ ...base, indexedDB: storageConfig.indexedDB, byteLimit: 90 });
    expect(() => storage.indexedDB!.open('foreign')).toThrow(/undeclared/i);
    expect(() => storage.indexedDB!.open('progress', 4)).toThrow(/version/i);
    const db = await request(storage.indexedDB!.open('progress'));
    const tx = db.transaction('players', 'readwrite');
    const committed = settled(tx);
    const store = tx.objectStore('players');
    store.put(7, 'hero');
    expect(() => store.put(9, 'unknown')).toThrow(/undeclared/i);
    expect(() => store.put(new Map([['level', 7]]), 'hero')).toThrow(/unsupported/i);
    expect(() => store.put(Uint8Array.of(1, 2, 3).subarray(1), 'hero')).toThrow(
      'Unsupported imported IndexedDB record value',
    );
    expect(() => store.put('あ'.repeat(100), 'hero')).toThrow(/quota/i);
    expect(() => store.openKeyCursor()).toThrow(/readonly/i);
    expect(await committed).toBe('committed');
    expect(await request(db.transaction('players').objectStore('players').get('hero'))).toBe(7);
  });

  it('reserves pending transactions together and retains only the latest committed value per key', async () => {
    const storage = create({ ...base, indexedDB: storageConfig.indexedDB, byteLimit: 96 });
    const db = await request(storage.indexedDB!.open('progress'));
    const first = db.transaction('players', 'readwrite');
    const firstDone = settled(first);
    first.objectStore('players').put('a'.repeat(45), 'hero');
    const competing = db.transaction('players', 'readwrite');
    const competingDone = settled(competing);
    expect(() => competing.objectStore('players').put('b'.repeat(45), 'hero')).toThrow(/quota/i);
    expect(await firstDone).toBe('committed');
    expect(await competingDone).toBe('committed');
    expect(await request(db.transaction('players').objectStore('players').get('hero'))).toBe('a'.repeat(45));

    const successive = db.transaction('players', 'readwrite');
    const done = settled(successive);
    const store = successive.objectStore('players');
    function replace(index: number) {
      const value = `wave ${index}`.padEnd(45, 'x');
      store.put(value, 'hero').addEventListener(
        'success',
        () => {
          if (index < 50) replace(index + 1);
        },
        { once: true },
      );
    }
    replace(1);
    expect(await done).toBe('committed');
    const after = await storage.capture();
    const restored = create({ ...base, indexedDB: storageConfig.indexedDB, byteLimit: 96 });
    await restored.restore(after);
    const restoredDb = await request(restored.indexedDB!.open('progress'));
    expect(await request(restoredDb.transaction('players').objectStore('players').get('hero'))).toBe(
      'wave 50'.padEnd(45, 'x'),
    );
  });

  it('keeps prior storage when compatibility, paths or a binary digest rejects a restore', async () => {
    const storage = create();
    storage.localStorage!.setItem('save', 'prior');
    const fs = makeMemfs();
    storage.attachMemfs(fs);
    fs.writeFile('/home/player/profile.dat', Uint8Array.of(7));
    const snapshot = await storage.capture();
    const incompatible = await packImportedSave({
      ...base,
      compatibility: { ...base.compatibility, namespace: 'foreign' },
      files: [],
    });
    await expect(storage.restore({ saveSchemaVersion: 1, data: incompatible })).rejects.toThrow(/compatibility/i);
    const foreign = await packImportedSave({
      ...base,
      files: [
        { path: 'local-storage.json', bytes: text.encode(JSON.stringify([['save', 'new']])) },
        { path: 'memfs/cache.dat', bytes: Uint8Array.of(9) },
      ],
    });
    await expect(storage.restore({ saveSchemaVersion: 1, data: foreign })).rejects.toThrow(/undeclared/i);
    const corrupt = new Uint8Array(snapshot.data);
    corrupt[corrupt.length - 1] ^= 1;
    await expect(storage.restore({ saveSchemaVersion: 1, data: corrupt })).rejects.toThrow(/digest/i);
    expect(storage.localStorage!.getItem('save')).toBe('prior');
    expect(fs.readFile('/home/player/profile.dat')).toEqual(Uint8Array.of(7));
    expect((await storage.capture()).data).toEqual(snapshot.data);
  });

  it('rolls back attached MEMFS if IndexedDB aborts while applying the restore', async () => {
    const storage = create();
    const fs = makeMemfs();
    storage.attachMemfs(fs);
    const file = '/home/player/profile.dat';
    async function snapshot(value: number) {
      const data = await packImportedSave({
        ...base,
        files: [
          { path: 'local-storage.json', bytes: text.encode(JSON.stringify([['save', String(value)]])) },
          { path: 'indexeddb.json', bytes: text.encode(JSON.stringify([['players', 'hero', value]])) },
          { path: 'memfs/profile.dat', bytes: Uint8Array.of(value) },
        ],
      });
      return { saveSchemaVersion: 1, data };
    }
    await storage.restore(await snapshot(7));
    const previous = await storage.capture();
    const next = await snapshot(9);
    const put = IDBObjectStore.prototype.put;
    const abortWrite = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof put>
    ) {
      const result = put.apply(this, args);
      result.addEventListener('success', () => this.transaction.abort(), { once: true });
      return result;
    });
    try {
      await expect(storage.restore(next)).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      abortWrite.mockRestore();
    }
    const db = await request(storage.indexedDB!.open('progress'));
    expect(await request(db.transaction('players').objectStore('players').get('hero'))).toBe(7);
    expect(storage.localStorage!.getItem('save')).toBe('7');
    expect(fs.readFile(file)).toEqual(Uint8Array.of(7));
    expect((await storage.capture()).data).toEqual(previous.data);
  });

  it('rejects unsafe MEMFS paths and exact-limit overflow while preserving a prior capture', async () => {
    expect(() => create({ ...base, memfs: { root: '/save', files: ['../other'] } })).toThrow(/path/i);
    expect(() => create({ ...base, memfs: { root: '/save', files: ['bad?.dat'] } })).toThrow(
      'Invalid imported MEMFS path',
    );
    expect(() => create({ ...base, memfs: { root: '/save', files: ['Name', 'name'] } })).toThrow(/duplicate/i);
    expect(() =>
      create({ ...base, localStorage: Array.from({ length: 257 }, (_value, index) => `entry-${index}`) }),
    ).toThrow(/entry limit/i);
    const storage = create({ ...base, memfs: storageConfig.memfs });
    const fs = makeMemfs();
    storage.attachMemfs(fs);
    fs.writeFile('/home/player/profile.dat', new Uint8Array(EXTERNAL_STORAGE_DEFAULT_BYTES));
    const snapshot = await storage.capture();
    expect((await unpackImportedSave(snapshot.data)).files[0]!.bytes.byteLength).toBe(EXTERNAL_STORAGE_DEFAULT_BYTES);
    fs.writeFile('/home/player/profile.dat', new Uint8Array(EXTERNAL_STORAGE_DEFAULT_BYTES + 1));
    await expect(storage.capture()).rejects.toThrow(/byte limit/i);
    fs.symlink('/home/player/profile.dat');
    await expect(storage.capture()).rejects.toThrow(/regular file/i);
    await expect(storage.restore(snapshot)).rejects.toThrow(/regular file/i);
    expect(fs.isFile(fs.lstat('/home/player/profile.dat').mode)).toBe(false);
    fs.unlink('/home/player/profile.dat');
    await storage.restore(snapshot);
    expect(fs.readFile('/home/player/profile.dat').byteLength).toBe(EXTERNAL_STORAGE_DEFAULT_BYTES);
  });

  it('enforces the combined archive limit across independent backend quotas', async () => {
    const storage = create({ ...base, localStorage: ['save'], memfs: storageConfig.memfs, byteLimit: 24 });
    const fs = makeMemfs();
    storage.attachMemfs(fs);
    storage.localStorage!.setItem('save', '42');
    fs.writeFile('/home/player/profile.dat', new Uint8Array(24));
    await expect(storage.capture()).rejects.toThrow(/quota/i);
    expect(storage.localStorage!.getItem('save')).toBe('42');
    expect(fs.readFile('/home/player/profile.dat').byteLength).toBe(24);
  });
});
