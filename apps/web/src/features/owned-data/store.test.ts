// @vitest-environment node
import { webcrypto } from 'node:crypto';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createOwnedDataStore, OwnedDataSignOutPendingError, type OwnedDataStoreDependencies } from './store';
import { importOwnedDataZip } from './zip';

type Node = Directory | FileEntry;
type Failures = {
  writeName?: string;
  closeName?: string;
  closeBeforeName?: string;
  onGetFile?: () => void;
  onRemove?: (name: string) => void;
  onWrite?: (name: string) => void;
  onClose?: (name: string) => void;
};

class FileEntry {
  readonly kind = 'file' as const;
  data = new Blob([]);
  getFileFailure?: Error;
  constructor(
    readonly name: string,
    private readonly failures: Failures,
  ) {}
  async getFile() {
    this.failures.onGetFile?.();
    if (this.getFileFailure) throw this.getFileFailure;
    return new File([this.data], this.name);
  }
  async createWritable() {
    let pending = new Blob([]);
    return {
      write: async (data: BlobPart) => {
        if (this.failures.writeName === this.name) {
          this.failures.writeName = undefined;
          throw new DOMException('quota exceeded', 'QuotaExceededError');
        }
        this.failures.onWrite?.(this.name);
        pending = new Blob([pending, data]);
      },
      close: async () => {
        this.failures.onClose?.(this.name);
        if (this.failures.closeBeforeName === this.name) {
          this.failures.closeBeforeName = undefined;
          throw new DOMException('commit failed', 'UnknownError');
        }
        this.data = pending;
        if (this.failures.closeName === this.name) {
          this.failures.closeName = undefined;
          throw new DOMException('commit outcome unknown', 'UnknownError');
        }
      },
      abort: async () => undefined,
    };
  }
}

class Directory {
  readonly kind = 'directory' as const;
  readonly entries = new Map<string, Node>();
  constructor(
    readonly name: string,
    readonly failures: Failures,
  ) {}
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    const entry = this.entries.get(name);
    if (entry instanceof Directory) return entry;
    if (entry) throw new DOMException('wrong type', 'TypeMismatchError');
    if (!options?.create) throw new DOMException('not found', 'NotFoundError');
    const next = new Directory(name, this.failures);
    this.entries.set(name, next);
    return next;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    const entry = this.entries.get(name);
    if (entry instanceof FileEntry) return entry;
    if (entry) throw new DOMException('wrong type', 'TypeMismatchError');
    if (!options?.create) throw new DOMException('not found', 'NotFoundError');
    const next = new FileEntry(name, this.failures);
    this.entries.set(name, next);
    return next;
  }
  async removeEntry(name: string) {
    if (!this.entries.delete(name)) throw new DOMException('not found', 'NotFoundError');
    this.failures.onRemove?.(name);
  }
  async *values() {
    yield* this.entries.values();
  }
}

function fixture() {
  const failures: Failures = {};
  const root = new Directory('root', failures);
  const queues = new Map<string, Promise<void>>();
  let userId: string | undefined = 'alice';
  let sessionId: string | undefined = 'session-alice';
  let revision = 0;
  const persist = vi.fn(async () => true);
  const lockRequested = vi.fn();
  const deps: OwnedDataStoreDependencies = {
    currentUserId: () => userId,
    currentSessionId: () => sessionId,
    getRoot: async () => root as unknown as FileSystemDirectoryHandle,
    requestPersistence: persist,
    randomId: () => `revision-${++revision}`,
    lock: async <T>(name: string, operation: () => Promise<T>) => {
      const previous = queues.get(name) ?? Promise.resolve();
      let release!: () => void;
      const next = new Promise<void>((resolve) => (release = resolve));
      queues.set(name, next);
      lockRequested();
      await previous;
      try {
        return await operation();
      } finally {
        release();
      }
    },
  };
  return {
    store: createOwnedDataStore(deps),
    otherTab: createOwnedDataStore(deps),
    lockRequested,
    root,
    failures,
    persist,
    setUser: (value?: string) => {
      userId = value;
      sessionId = value && `session-${value}`;
    },
    renewSession: () => (sessionId = 'replacement-session'),
  };
}

const pack = (contents = 'invented bytes') => ({
  packId: 'example',
  edition: 'edition-one',
  provenance: 'player-confirmed' as const,
  requiredPaths: ['Data/marker.dat'],
  files: [
    { path: 'Data/marker.dat', blob: new Blob([contents]) },
    { path: 'Data/extra.dat', blob: new Blob(['synthetic extra']) },
  ],
});

function storedPack(root: Directory, packId = 'example'): Directory {
  const base = root.entries.get('ogm-owned-data-v1') as Directory;
  const account = [...base.entries.values()][0] as Directory;
  return account.entries.get(`p-${packId}`) as Directory;
}

async function abandonedRevision(packDirectory: Directory): Promise<void> {
  const orphan = await packDirectory.getDirectoryHandle('r-crashed', { create: true });
  await orphan.getFileHandle('pending', { create: true });
  const payload = await orphan.getFileHandle('0', { create: true });
  payload.data = new Blob(['synthetic abandoned data']);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto));

describe('player-owned data store', () => {
  it('checks for files to clean up without opening pack contents or exposing another account', async () => {
    const f = fixture();
    expect(await f.store.hasCachedFiles()).toBe(false);
    await f.store.importPack(pack());
    f.failures.onGetFile = () => {
      throw new Error('Could not read local files');
    };
    expect(await f.store.hasCachedFiles()).toBe(true);
    f.setUser('bob');
    expect(await f.store.hasCachedFiles()).toBe(false);
    f.setUser('alice');
    await f.store.deleteAll();
    expect(await f.store.hasCachedFiles()).toBe(false);
  });

  it('prevents another tab with the old session from restoring files during sign-out', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const signingOut = deferred();
    const signOutFinished = deferred();
    const cleanup = f.store.deleteAll({
      checkCurrent: async () => undefined,
      finish: async () => {
        signingOut.resolve();
        await signOutFinished.promise;
      },
    });
    await expect(Promise.race([signingOut.promise.then(() => true), cleanup.then(() => false)])).resolves.toBe(true);

    const queued = deferred();
    f.lockRequested.mockImplementationOnce(queued.resolve);
    const imported = expect(f.otherTab.importPack(pack())).rejects.toThrow(OwnedDataSignOutPendingError);
    await queued.promise;
    signOutFinished.resolve();

    await cleanup;
    await imported;
    f.renewSession();
    expect(await f.store.listPacks()).toEqual([]);
    await expect(f.store.importPack(pack())).resolves.toMatchObject({ packId: 'example' });
  });

  it('resumes interrupted sign-out without clearing the fence or deleting a newer session’s pack', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    await expect(
      f.store.deleteAll({
        checkCurrent: async () => undefined,
        finish: async () => {
          throw new Error('Sign-out response lost');
        },
      }),
    ).rejects.toThrow('Sign-out response lost');

    expect(await f.store.hasCachedFiles()).toBe(true);
    await expect(f.otherTab.importPack(pack())).rejects.toThrow(OwnedDataSignOutPendingError);

    f.renewSession();
    expect(await f.store.listPacks()).toEqual([]);
    await f.store.importPack(pack('new session'));
    f.setUser('alice');

    const retry = { checkCurrent: vi.fn(), finish: vi.fn() };
    await f.store.deleteAll(retry);
    expect(retry.checkCurrent).not.toHaveBeenCalled();
    expect(retry.finish).toHaveBeenCalledOnce();
    await expect(f.otherTab.getPack('example')).rejects.toThrow(OwnedDataSignOutPendingError);
    f.renewSession();
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('new session');
  });

  it('preserves the account files when the live session changed before cleanup', async () => {
    const f = fixture();
    await f.store.importPack(pack('new session files'));
    const cleanup = {
      checkCurrent: vi.fn().mockRejectedValue(new Error('The live session changed')),
      finish: vi.fn(),
    };

    await expect(f.store.deleteAll(cleanup)).rejects.toThrow('The live session changed');
    expect(cleanup.finish).not.toHaveBeenCalled();
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('new session files');
  });

  it('fences the old session if cleanup stops after removing the account directory', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const cleanup = { checkCurrent: vi.fn(), finish: vi.fn() };
    f.failures.onRemove = (name) => {
      if (name.startsWith('u-')) throw new Error('Cleanup interrupted');
    };
    await expect(f.store.deleteAll(cleanup)).rejects.toThrow('Cleanup interrupted');
    expect(cleanup.finish).not.toHaveBeenCalled();
    expect(await f.store.hasCachedFiles()).toBe(true);
    await expect(f.otherTab.importPack(pack())).rejects.toThrow(OwnedDataSignOutPendingError);

    f.failures.onRemove = undefined;
    await f.store.deleteAll(cleanup);
    expect(cleanup.finish).toHaveBeenCalledOnce();
    f.renewSession();
    expect(await f.store.listPacks()).toEqual([]);
  });

  it('preserves a newer session’s files when an older tab retries interrupted deletion', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const cleanup = { checkCurrent: vi.fn(), finish: vi.fn() };
    f.failures.onRemove = () => {
      throw new Error('Cleanup interrupted');
    };
    await expect(f.store.deleteAll(cleanup)).rejects.toThrow('Cleanup interrupted');

    f.failures.onRemove = undefined;
    f.renewSession();
    await f.store.importPack(pack('new session files'));
    f.setUser('alice');
    cleanup.checkCurrent.mockRejectedValueOnce(new Error('The live session changed'));
    await expect(f.store.deleteAll(cleanup)).rejects.toThrow('The live session changed');
    expect(cleanup.finish).not.toHaveBeenCalled();

    f.renewSession();
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('new session files');
  });

  it('commits a streamed ZIP and preserves the pack if a replacement fails its checksum', async () => {
    const f = fixture();
    const marker = 'synthetic stored archive entry';
    const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
    await writer.add('Data/marker.dat', new TextReader(marker), { level: 0 });
    const archive = await writer.close();
    const declaration = {
      id: 'example',
      title: 'Example game',
      accepts: ['zip' as const],
      detect: [{ path: 'Data/marker.dat' }],
      mount: '/Example',
    };
    await importOwnedDataZip(archive, declaration, f.store);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe(marker);

    const damaged = Buffer.from(await archive.arrayBuffer());
    const offset = damaged.indexOf(marker);
    expect(offset).toBeGreaterThan(0);
    damaged[offset] = 0;
    await expect(importOwnedDataZip(new Blob([damaged]), declaration, f.store)).rejects.toThrow(/damaged/i);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe(marker);
    expect(storedPack(f.root).entries.has('r-revision-2')).toBe(false);
  });

  it('stores files locally, lists them per account and deletes only that account’s pack', async () => {
    const f = fixture();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const info = await f.store.importPack(pack());
    expect(info).toMatchObject({
      packId: 'example',
      edition: 'edition-one',
      provenance: 'player-confirmed',
      persistent: true,
    });
    expect(f.persist).toHaveBeenCalledOnce();
    expect((await f.store.getPack('example'))?.files.map((file) => file.path)).toEqual([
      'Data/marker.dat',
      'Data/extra.dat',
    ]);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('invented bytes');
    expect(await f.store.listPacks()).toHaveLength(1);

    f.setUser('bob');
    expect(await f.store.getPack('example')).toBeUndefined();
    expect(await f.store.listPacks()).toEqual([]);
    await f.store.importPack(pack('bob bytes'));
    await f.store.deleteAll();
    f.setUser('alice');
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('invented bytes');
    await f.store.deletePack('example');
    expect(await f.store.getPack('example')).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('rejects unsafe paths, missing markers, duplicate names and missing ownership before storing anything', async () => {
    const { store, root } = fixture();
    await expect(
      store.importPack({ ...pack(), files: [{ path: '../marker', blob: new Blob(['x']) }] }),
    ).rejects.toThrow();
    await expect(store.importPack({ ...pack(), requiredPaths: ['not-present'] })).rejects.toThrow();
    await expect(store.importPack({ ...pack(), files: [pack().files[0]!, pack().files[0]!] })).rejects.toThrow();
    await expect(
      store.importPack({ ...pack(), files: [pack().files[0]!, { path: 'Data', blob: new Blob(['x']) }] }),
    ).rejects.toThrow();
    await expect(
      store.importPack({ ...pack(), files: [pack().files[0]!, { path: 'data', blob: new Blob(['x']) }] }),
    ).rejects.toThrow();
    for (const segment of [
      '__proto__',
      'constructor',
      'prototype',
      'CONSTRUCTOR',
      'toString',
      'valueOf',
      'hasOwnProperty',
    ]) {
      await expect(
        store.importPack({
          ...pack(),
          files: [...pack().files, { path: `Data/${segment}/value`, blob: new Blob(['x']) }],
        }),
      ).rejects.toThrow();
    }
    await expect(
      store.importPack({ ...pack(), files: [pack().files[0]!, { path: 'data/MARKER.dat', blob: new Blob(['x']) }] }),
    ).rejects.toThrow();
    await expect(
      store.importPack({
        ...pack(),
        files: [
          ...pack().files,
          { path: 'Data/é.txt', blob: new Blob(['x']) },
          { path: 'data/é.TXT', blob: new Blob(['x']) },
        ],
      }),
    ).rejects.toThrow();
    await expect(
      store.importPack({
        ...pack(),
        files: [...pack().files, { path: `${'a'.repeat(250)}/longer`, blob: new Blob(['x']) }],
      }),
    ).rejects.toThrow();
    await expect(store.importPack({ ...pack(), provenance: '' as 'player-confirmed' })).rejects.toThrow();
    await expect(store.importPack({ ...pack(), packId: '../other' })).rejects.toThrow();
    expect(root.entries.size).toBe(0);
  });

  it('leaves the previous committed pack intact when a replacement fails', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.writeName = 'manifest.json';
    await expect(f.store.importPack(pack('after'))).rejects.toThrow();
    expect(storedPack(f.root).entries.has('r-revision-2')).toBe(false);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('before');
  });

  it('retains committed files if a pointer close reports an uncertain result', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.closeName = 'manifest.json';
    await expect(f.store.importPack(pack('after'))).rejects.toThrow();
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('after');
    await f.store.importPack(pack('latest'));
    expect(storedPack(f.root).entries.has('r-revision-2')).toBe(true);
  });

  it('removes an interrupted staging revision without deleting the current or previously committed revisions', async () => {
    const f = fixture();
    let markerPrecededPayload = false;
    f.failures.onWrite = (name) => {
      if (name !== '0') return;
      const revision = storedPack(f.root).entries.get('r-revision-1') as Directory;
      markerPrecededPayload = revision.entries.has('pending');
    };
    await f.store.importPack(pack('old'));
    f.failures.onWrite = undefined;
    expect(markerPrecededPayload).toBe(true);
    await f.store.importPack(pack('current'));
    const stored = storedPack(f.root);
    await abandonedRevision(stored);
    expect((await f.store.listPacks()).map((entry) => entry.packId)).toEqual(['example']);
    expect(stored.entries.has('r-crashed')).toBe(false);
    expect(stored.entries.has('r-revision-1')).toBe(true);
    expect(stored.entries.has('r-revision-2')).toBe(true);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('current');
  });

  it('cleans interrupted first imports only when a valid empty pointer exists', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const base = f.root.entries.get('ogm-owned-data-v1') as Directory;
    const account = [...base.entries.values()][0] as Directory;
    const empty = await account.getDirectoryHandle('p-empty', { create: true });
    const pointer = await empty.getFileHandle('manifest.json', { create: true });
    pointer.data = new Blob([JSON.stringify({ version: 1, packId: 'empty', empty: true })]);
    await abandonedRevision(empty);
    expect(await f.store.getPack('empty')).toBeUndefined();
    expect(empty.entries.has('r-crashed')).toBe(false);
  });

  it.each(['writeName', 'closeBeforeName'] as const)(
    'retries first initialization after %s fails without creating any payload',
    async (failure) => {
      const f = fixture();
      f.failures[failure] = 'manifest.json';
      await expect(f.store.importPack(pack())).rejects.toThrow();
      const stored = storedPack(f.root);
      expect([...stored.entries.keys()]).toEqual(['manifest.json']);
      expect((stored.entries.get('manifest.json') as FileEntry).data.size).toBe(0);
      expect(await f.store.listPacks()).toEqual([]);
      expect(await f.store.getPack('example')).toBeUndefined();
      await f.store.importPack(pack('retry'));
      expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('retry');
      // Once any payload exists, the same empty pointer is corruption, not an initialization retry.
      (stored.entries.get('manifest.json') as FileEntry).data = new Blob([]);
      expect(await f.store.listPacks()).toEqual([{ packId: 'example', status: 'damaged' }]);
      await expect(f.store.importPack(pack('retry again'))).rejects.toThrow(/damaged/i);
      expect(stored.entries.has('r-revision-1')).toBe(true);
    },
  );

  it('cleans a previously interrupted revision before beginning another import', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    const stored = storedPack(f.root);
    await abandonedRevision(stored);
    await f.store.importPack(pack('after'));
    expect(stored.entries.has('r-crashed')).toBe(false);
    expect(stored.entries.has('r-revision-1')).toBe(true);
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('after');
  });

  it('keeps interrupted data if the pointer is unreadable or the session changes', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const stored = storedPack(f.root);
    await abandonedRevision(stored);
    const pointer = stored.entries.get('manifest.json') as FileEntry;
    const original = pointer.data;
    pointer.data = new Blob(['{']);
    await expect(f.store.getPack('example')).rejects.toThrow(/damaged/i);
    expect(stored.entries.has('r-crashed')).toBe(true);
    pointer.data = original;
    stored.entries.delete('manifest.json');
    await expect(f.store.getPack('example')).rejects.toThrow(/damaged/i);
    expect(stored.entries.has('r-crashed')).toBe(true);
    stored.entries.set('manifest.json', pointer);
    f.failures.onGetFile = () => f.setUser('bob');
    await expect(f.store.getPack('example')).rejects.toThrow(/session/i);
    expect(stored.entries.has('r-crashed')).toBe(true);
  });

  it('lists damaged and healthy packs independently without hiding permission or session errors', async () => {
    const f = fixture();
    await f.store.importPack(pack('original'));
    await f.store.importPack({ ...pack('healthy'), packId: 'healthy' });
    const damaged = storedPack(f.root);
    await abandonedRevision(damaged);
    (damaged.entries.get('manifest.json') as FileEntry).data = new Blob(['{']);

    expect(await f.store.listPacks()).toEqual([
      { packId: 'example', status: 'damaged' },
      expect.objectContaining({ packId: 'healthy', status: 'ready', provenance: 'player-confirmed' }),
    ]);
    expect(damaged.entries.has('r-crashed')).toBe(true);
    expect(await (await f.store.getPack('healthy'))!.files[0]!.blob.text()).toBe('healthy');

    const denied = new DOMException('blocked', 'NotAllowedError');
    f.failures.onGetFile = () => {
      throw denied;
    };
    await expect(f.store.listPacks()).rejects.toBe(denied);
    f.failures.onGetFile = () => f.setUser('bob');
    await expect(f.store.listPacks()).rejects.toThrow(/session/i);

    f.failures.onGetFile = undefined;
    f.setUser('alice');
    await f.store.deletePack('example');
    expect((await f.store.listPacks()).map((entry) => entry.packId)).toEqual(['healthy']);
  });

  it.each(['missing', 'truncated', 'directory', 'vanished'] as const)(
    'reports a %s data file as damaged without hiding healthy packs or deleting pending data',
    async (failure) => {
      const f = fixture();
      await f.store.importPack(pack('original'));
      await f.store.importPack({ ...pack('healthy'), packId: 'healthy' });
      const damaged = storedPack(f.root);
      await abandonedRevision(damaged);
      const revision = damaged.entries.get('r-revision-1') as Directory;
      const file = revision.entries.get('0') as FileEntry;
      if (failure === 'missing') revision.entries.delete('0');
      if (failure === 'truncated') file.data = new Blob([]);
      if (failure === 'directory') revision.entries.set('0', new Directory('0', f.failures));
      if (failure === 'vanished') file.getFileFailure = new DOMException('file vanished', 'NotFoundError');

      expect(await f.store.listPacks()).toEqual([
        { packId: 'example', status: 'damaged' },
        expect.objectContaining({ packId: 'healthy', status: 'ready' }),
      ]);
      expect(damaged.entries.has('r-crashed')).toBe(true);
      await expect(f.store.getPack('example')).rejects.toThrow(/damaged/i);
      expect(await (await f.store.getPack('healthy'))!.files[0]!.blob.text()).toBe('healthy');
      const denied = new DOMException('blocked', 'NotAllowedError');
      const healthy = storedPack(f.root, 'healthy').entries.get('r-revision-2') as Directory;
      (healthy.entries.get('0') as FileEntry).getFileFailure = denied;
      await expect(f.store.listPacks()).rejects.toBe(denied);
      await expect(f.store.getPack('healthy')).rejects.toBe(denied);
    },
  );

  it.each([
    { order: [0, 1] as const, firstToLock: 'one', expectedFiles: ['two', 'two extra'] },
    { order: [1, 0] as const, firstToLock: 'two', expectedFiles: ['one', 'synthetic extra'] },
  ])(
    'serializes simultaneous replacements when pack $firstToLock reaches the lock first',
    async ({ order, expectedFiles }) => {
      const f = fixture();
      const first = pack('one');
      const second = pack('two');
      second.files[1] = { path: 'Data/extra.dat', blob: new Blob(['two extra']) };

      // Both imports hash the account before requesting the lock.
      const accountHash = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode('alice'));
      const pendingDigest = () => {
        let complete!: () => void;
        const promise = new Promise<ArrayBuffer>((resolve) => {
          complete = () => resolve(accountHash);
        });
        return { promise, complete };
      };
      const digests = [pendingDigest(), pendingDigest()] as const;
      const digest = vi
        .spyOn(webcrypto.subtle, 'digest')
        .mockReturnValueOnce(digests[0].promise)
        .mockReturnValueOnce(digests[1].promise);
      try {
        const replacements = Promise.all([f.store.importPack(first), f.store.importPack(second)]);
        digests[order[0]].complete();
        digests[order[1]].complete();
        await replacements;
      } finally {
        digest.mockRestore();
      }

      const result = (await f.store.getPack('example'))!;
      expect(await Promise.all(result.files.map(({ blob }) => blob.text()))).toEqual(expectedFiles);
    },
  );

  it('copies the validated file list before asynchronous storage begins', async () => {
    const f = fixture();
    const selected = pack();
    const importing = f.store.importPack(selected);
    selected.files[0] = { path: '../escape', blob: new Blob(['changed']) };
    await importing;
    const loaded = (await f.store.getPack('example'))!;
    expect(loaded.files[0]!.path).toBe('Data/marker.dat');
    expect(await loaded.files[0]!.blob.text()).toBe('invented bytes');
  });

  it('does not return the previous account’s files when the session changes during a read', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    f.failures.onGetFile = () => f.setUser('bob');
    await expect(f.store.getPack('example')).rejects.toThrow(/session/i);
    expect(await f.store.getPack('example')).toBeUndefined();
  });

  it('rejects files whose shared directories have inconsistent spelling', async () => {
    const f = fixture();
    await expect(
      f.store.importPack({
        ...pack(),
        files: [
          { path: 'Data/marker.dat', blob: new Blob(['first']) },
          { path: 'data/other.dat', blob: new Blob(['second']) },
        ],
      }),
    ).rejects.toThrow(/path/i);
  });

  it('does not replace a committed pack if the session changes while importing', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.onWrite = () => f.setUser('bob');
    await expect(f.store.importPack(pack('after'))).rejects.toThrow(/session/i);
    f.failures.onWrite = undefined;
    f.setUser('alice');
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('before');
  });

  it('aborts before committing if the account changes during the pointer write', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.onWrite = (name) => {
      if (name === 'manifest.json') f.setUser('bob');
    };
    await expect(f.store.importPack(pack('after'))).rejects.toThrow(/session/i);
    f.failures.onWrite = undefined;
    f.setUser('alice');
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('before');
  });

  it('restores the previous pointer when the session changes while its replacement closes', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.onClose = (name) => {
      if (name === 'manifest.json') f.setUser('bob');
    };
    await expect(f.store.importPack(pack('after'))).rejects.toThrow(/session/i);
    f.failures.onClose = undefined;
    f.setUser('alice');
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('before');
  });

  it('restores the previous pointer when a session change coincides with an uncertain close', async () => {
    const f = fixture();
    await f.store.importPack(pack('before'));
    f.failures.closeName = 'manifest.json';
    f.failures.onClose = (name) => {
      if (name === 'manifest.json') f.setUser('bob');
    };
    await expect(f.store.importPack(pack('after'))).rejects.toThrow();
    f.failures.onClose = undefined;
    f.setUser('alice');
    expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('before');
  });

  it.each([false, true])(
    'reports an uncertain outcome if session-change rollback fails (close failed: %s)',
    async (closeFailed) => {
      const f = fixture();
      await f.store.importPack(pack('before'));
      if (closeFailed) f.failures.closeName = 'manifest.json';
      f.failures.onClose = (name) => {
        if (name !== 'manifest.json') return;
        f.failures.onClose = undefined;
        f.setUser('bob');
        f.failures.writeName = 'manifest.json';
      };
      await expect(f.store.importPack(pack('after'))).rejects.toThrow(/outcome is uncertain/i);
      f.setUser('alice');
      expect(await (await f.store.getPack('example'))!.files[0]!.blob.text()).toBe('after');
      expect(storedPack(f.root).entries.has('r-revision-1')).toBe(true);
    },
  );

  it('rejects an in-flight read after the same account signs in with a new session', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    f.failures.onGetFile = () => f.renewSession();
    await expect(f.store.getPack('example')).rejects.toThrow(/session/i);
  });

  it('rejects a stored record with paths that collide after normalization', async () => {
    const f = fixture();
    await f.store.importPack(pack());
    const base = f.root.entries.get('ogm-owned-data-v1') as Directory;
    const account = [...base.entries.values()][0] as Directory;
    const stored = account.entries.get('p-example') as Directory;
    const pointer = stored.entries.get('manifest.json') as FileEntry;
    const record = JSON.parse(await pointer.data.text()) as { files: { path: string }[] };
    record.files[1]!.path = 'data/MARKER.dat';
    pointer.data = new Blob([JSON.stringify(record)]);
    await expect(f.store.getPack('example')).rejects.toThrow(/damaged/i);
  });

  it('requires a signed-in user and reports denied persistence without losing data', async () => {
    const f = fixture();
    f.persist.mockResolvedValueOnce(false);
    expect((await f.store.importPack(pack())).persistent).toBe(false);
    expect(await f.store.getPack('example')).toBeDefined();
    f.setUser();
    await expect(f.store.listPacks()).rejects.toThrow(/sign in/i);
  });
});
