import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { IndexedDbSaveStore } from './local-store.js';
import { Outbox } from './outbox.js';

const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  device: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
} as const;
const databases: string[] = [];
const clients: SaveClient<unknown>[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.dispose();
  await Promise.all(databases.splice(0).map((name) => Outbox.deleteDatabase(name)));
  localStorage.clear();
});

const localOptions = {
  mode: 'local',
  gameId: ids.game,
  deviceId: ids.device,
  buildId: ids.build,
  releaseId: 'rel_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  profileId: 'prf_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  now: () => 0,
} as const;
const save = { saveSchemaVersion: 1, data: { hp: 3 } };

function databaseName() {
  const name = `ogm-local-test-${crypto.randomUUID()}`;
  // Deleting an IndexedDB database does not depend on its schema.
  databases.push(name);
  return name;
}

describe('local save client', () => {
  it('restores a durable slot and retains its unsigned envelope without making network calls', async () => {
    const name = databaseName();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      const store = await IndexedDbSaveStore.open(name);
      const client = new SaveClient({ ...localOptions, store });
      clients.push(client);
      await client.start();
      expect(await client.put('auto', { ...save, reason: 'hidden' }, { ifMatch: 7 })).toEqual({
        state: 'saved_local',
        revision: 7,
      });
      client.dispose();

      const reopened = await IndexedDbSaveStore.open(name);
      const next = new SaveClient({ ...localOptions, buildId: 'new-build', store: reopened });
      clients.push(next);
      window.dispatchEvent(new Event('online'));
      await next.drain(true);
      expect(await next.load('auto', { schema: 1 })).toEqual({ status: 'ok', save, revision: 7 });
      expect(await reopened.pending()).toEqual([
        {
          v: 1,
          type: 'save',
          id: `${ids.device}:1`,
          device: ids.device,
          seq: 1,
          game: ids.game,
          release: localOptions.releaseId,
          build: ids.build,
          profile: localOptions.profileId,
          slot: 'auto',
          reason: 'hidden',
          baseRevision: 7,
          ...save,
          at: '1970-01-01T00:00:00.000Z',
          clock: 'untrusted',
        },
      ]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('isolates games and profiles and allocates device sequences across connections', async () => {
    const name = databaseName();
    const store = await IndexedDbSaveStore.open(name);
    const first = new SaveClient({ ...localOptions, store });
    clients.push(first);
    const otherGame = new SaveClient({
      ...localOptions,
      gameId: 'other-game',
      store: await IndexedDbSaveStore.open(name),
    });
    clients.push(otherGame);
    const otherProfile = new SaveClient({
      ...localOptions,
      profileId: 'other-profile',
      store: await IndexedDbSaveStore.open(name),
    });
    clients.push(otherProfile);

    await Promise.all([
      first.put('auto', { ...save, reason: 'manual' }),
      otherGame.put('auto', { ...save, data: { hp: 4 }, reason: 'manual' }),
      otherProfile.put('auto', { ...save, data: { hp: 5 }, reason: 'manual' }),
    ]);
    expect((await store.pending()).map(({ seq }) => seq)).toEqual([1, 2, 3]);
    expect(await first.load('auto', { schema: 1 })).toMatchObject({ save: { data: { hp: 3 } } });
    expect(await otherGame.load('auto', { schema: 1 })).toMatchObject({ save: { data: { hp: 4 } } });
    expect(await otherProfile.load('auto', { schema: 1 })).toMatchObject({ save: { data: { hp: 5 } } });
  });

  it('snapshots game state before waiting for the local write transaction', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    const data = { hp: 3 };
    const writing = client.put('auto', { ...save, data, reason: 'manual' });
    data.hp = 4;

    await writing;
    expect(await client.load('auto', { schema: 1 })).toMatchObject({ save: { data: { hp: 3 } } });
  });
});

describe('local save payloads', () => {
  it('preserves a portable slot when given binary save data', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' });

    await expect(client.put('auto', { ...save, data: new Uint8Array([1]), reason: 'manual' })).rejects.toThrow(
      'Portable saves require JSON data',
    );

    expect(await client.load('auto', { schema: 1 })).toEqual({ status: 'ok', save, revision: 0 });
  });

  it('leaves the previous slot intact when a direct local write has an invalid schema version', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' });
    const previous = await store.pending();

    await expect(client.put('auto', { ...save, saveSchemaVersion: Number.NaN, reason: 'hidden' })).rejects.toThrow(
      'saveSchemaVersion must be a nonnegative safe integer',
    );

    expect(await store.pending()).toEqual(previous);
    expect(await client.load('auto', { schema: 1 })).toMatchObject({ status: 'ok', save });
  });
});

describe('local save validation', () => {
  it('rejects an invalid server ancestor before creating a local slot', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);

    await expect(client.put('auto', { ...save, reason: 'manual' }, { ifMatch: -1 })).rejects.toThrow(
      'baseRevision must be a nonnegative safe integer',
    );

    expect(await store.pending()).toEqual([]);
    await client.put('auto', { ...save, reason: 'manual' }, { ifMatch: 7 });
    expect(await store.pending()).toMatchObject([{ seq: 1, baseRevision: 7 }]);
  });

  it('requests strict durability for the local record and sequence transaction', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    try {
      await client.put('auto', { ...save, reason: 'hidden' });

      expect(transaction).toHaveBeenCalledWith(['slots', 'sequences'], 'readwrite', { durability: 'strict' });
    } finally {
      transaction.mockRestore();
    }
  });

  it('rejects a large UTF-8 envelope at the Mini budget and leaves the previous save in place', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store, profile: 'mini' as const });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' });
    const [previous] = await store.pending();
    const data = 'é'.repeat(32_768);
    const bytes = new TextEncoder().encode(JSON.stringify({ ...previous, id: `${ids.device}:2`, seq: 2, data }));

    await expect(client.put('auto', { ...save, data, reason: 'manual' })).rejects.toThrow(
      `${bytes.byteLength} bytes exceeds maxBytes 65536`,
    );
    expect(await client.load('auto', { schema: 1 })).toEqual({ status: 'ok', save, revision: 0 });
    expect(await store.pending()).toEqual([previous]);
    expect(client.state('auto')).toBe('saved_local');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('rejects an invalid local save byte limit (%s)', async (maxBytes) => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store, maxBytes });
    clients.push(client);

    await expect(client.put('auto', { ...save, reason: 'manual' })).rejects.toThrow(
      'maxBytes must be a nonnegative safe integer',
    );
    expect(await store.pending()).toEqual([]);
  });

  it('persists one explicit migration without changing the server ancestor', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    const migrate = vi.fn(() => ({ saveSchemaVersion: 2, data: { hp: 4 } }));
    await client.put('auto', { ...save, reason: 'manual' }, { ifMatch: 7 });

    const context = { schema: 2, migratesFrom: 1, migrate };
    expect(await client.load('auto', context)).toMatchObject({ status: 'needs_migration', revision: 7 });
    expect(await client.load('auto', context)).toMatchObject({ status: 'ok', revision: 7 });
    expect(migrate).toHaveBeenCalledOnce();
    expect(await store.pending()).toMatchObject([
      { seq: 2, reason: 'migration', baseRevision: 7, saveSchemaVersion: 2 },
    ]);
  });
});

describe('local save migration', () => {
  it('returns the committed migration snapshot even when the original data changes during the write', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' });

    const data = { hp: 4 };
    const migrate = () => {
      queueMicrotask(() => {
        data.hp = 5;
      });
      return { saveSchemaVersion: 2, data, thumbnail: 'data:image/webp;base64,UklGRg==' };
    };
    const migrated = { saveSchemaVersion: 2, data: { hp: 4 } };
    expect(await client.load('auto', { schema: 2, migratesFrom: 1, migrate })).toEqual({
      status: 'needs_migration',
      save: migrated,
      revision: 0,
    });
    expect(await client.load('auto', { schema: 2 })).toEqual({ status: 'ok', save: migrated, revision: 0 });
  });

  it('keeps the stored server ancestor on subsequent local writes', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' }, { ifMatch: 7 });

    await expect(client.put('auto', { ...save, data: { hp: 4 }, reason: 'hidden' }, { ifMatch: 8 })).resolves.toEqual({
      state: 'saved_local',
      revision: 7,
    });
    expect(await store.pending()).toMatchObject([{ seq: 2, baseRevision: 7, data: { hp: 4 } }]);
  });

  it('preserves the original slot when a migration returns the wrong schema', async () => {
    const store = await IndexedDbSaveStore.open(databaseName());
    const client = new SaveClient({ ...localOptions, store });
    clients.push(client);
    await client.put('auto', { ...save, reason: 'manual' });
    const previous = await store.pending();

    await expect(
      client.load('auto', { schema: 2, migratesFrom: 1, migrate: () => ({ saveSchemaVersion: 3, data: { hp: 4 } }) }),
    ).rejects.toThrow('Save migration returned schema 3, expected 2');
    expect(await store.pending()).toEqual(previous);
    expect(await client.load('auto', { schema: 1 })).toMatchObject({ status: 'ok', save });
  });

  it('preserves the migrated slot when an older build writes to it', async () => {
    const name = databaseName();
    const store = await IndexedDbSaveStore.open(name);
    const older = new SaveClient({ ...localOptions, store });
    const newer = new SaveClient({ ...localOptions, buildId: 'new-build', store: await IndexedDbSaveStore.open(name) });
    clients.push(older, newer);
    await older.put('auto', { ...save, reason: 'manual' });
    const migrated = { saveSchemaVersion: 2, data: { hp: 4 } };
    await newer.load('auto', { schema: 2, migratesFrom: 1, migrate: () => migrated });
    const previous = await store.pending();

    await expect(older.put('auto', { ...save, reason: 'hidden' })).rejects.toThrow(
      'Cannot replace local save schema 2 with older schema 1',
    );
    expect(await store.pending()).toEqual(previous);
    expect(await newer.load('auto', { schema: 2 })).toMatchObject({ status: 'ok', save: migrated });
  });
});
