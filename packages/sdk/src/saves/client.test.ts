import 'fake-indexeddb/auto';

import { packImportedSave } from '@ogm/contracts/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { IndexedDbSaveStore } from './local-store.js';
import { Outbox } from './outbox.js';

const ids = {
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  device: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  tab: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
} as const;

const databases: string[] = [];
const clients: SaveClient<unknown>[] = [];

async function setup(
  fetch: typeof globalThis.fetch,
  encode?: (value: unknown) => Promise<Uint8Array>,
  name = `ogm-client-test-${crypto.randomUUID()}`,
) {
  databases.push(name);
  const outbox = await Outbox.open(name);
  const onlineTarget = new EventTarget();
  const client = new SaveClient({
    baseUrl: 'https://app.test/api/v1',
    userId: ids.user,
    gameId: ids.game,
    deviceId: ids.device,
    tabId: ids.tab,
    branchId: ids.branch,
    buildId: ids.build,
    outbox,
    fetch,
    onlineTarget,
    encode: encode ?? (async (value) => new TextEncoder().encode(JSON.stringify(value))),
  });
  clients.push(client as SaveClient<unknown>);
  return { client, outbox, onlineTarget };
}

afterEach(async () => {
  for (const client of clients.splice(0)) client.dispose();
  await Promise.all(databases.splice(0).map((name) => Outbox.deleteDatabase(name)));
  localStorage.clear();
});

describe('save client', () => {
  it('renews an active play lease without implicitly taking it over', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ expiresAt: 'later' }));
    const { client } = await setup(fetch as typeof globalThis.fetch);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await client.lease();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(fetch.mock.calls.map((call) => String(call[0]))).toContain(
        `https://app.test/api/v1/games/${ids.game}/saves/lease/heartbeat`,
      );
      expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({ takeover: false });
      client.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not reacquire a lease after disposal while a heartbeat is in flight', async () => {
    let finish!: (response: Response) => void;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ expiresAt: 'later' }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    const { client } = await setup(fetch);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await client.lease();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(finish).toBeTypeOf('function');
      client.dispose();
      finish(Response.json({ heldBy: 'other' }, { status: 423 }));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('uploads from the outbox and reaches saved_cloud', async () => {
    const fetch = vi.fn(async () => Response.json({ revision: 1 }));
    const { client, outbox } = await setup(fetch as typeof globalThis.fetch);

    expect(await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' })).toEqual({
      state: 'saved_cloud',
      revision: 1,
    });
    expect(await outbox.pending()).toEqual([]);
    expect(fetch).toHaveBeenCalledWith(
      `https://app.test/api/v1/games/${ids.game}/saves/auto`,
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({
          'idempotency-key': expect.stringMatching(new RegExp(`^${ids.device}:\\d+$`)),
        }),
      }),
    );
  });

  it('snapshots JSON before waiting for a cloud write', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ revision: 1 }));
    const { client } = await setup(fetch);
    const data = { hp: 3 };
    const writing = client.put('auto', { saveSchemaVersion: 1, data, reason: 'manual' });
    data.hp = 4;

    await writing;
    const body = fetch.mock.calls[0]?.[1]?.body as ArrayBuffer;
    expect(JSON.parse(new TextDecoder().decode(body))).toEqual({ saveSchemaVersion: 1, data: { hp: 3 } });
  });

  it('snapshots imported bytes before waiting for a cloud write', async () => {
    const data = await packImportedSave({
      saveSchemaVersion: 1,
      compatibility: {
        upstream: 'u1',
        engine: 'e1',
        game: 'g1',
        mods: [],
        shim: 's1',
        format: 'f1',
        namespace: 'main',
      },
      files: [{ path: 'save.dat', bytes: new Uint8Array([1, 2, 3]) }],
    });
    const original = data.slice();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ revision: 1 }));
    const { client } = await setup(fetch, async (value) => (value as { data: Uint8Array }).data);
    const writing = client.put('auto', { saveSchemaVersion: 1, data, reason: 'manual' });
    data.fill(0);

    await writing;
    expect(new Uint8Array(fetch.mock.calls[0]?.[1]?.body as ArrayBuffer)).toEqual(original);
  });

  it('reads cloud connection settings from the original options', async () => {
    const name = `ogm-client-test-${crypto.randomUUID()}`;
    databases.push(name);
    const fetch = vi.fn(async () => Response.json({ revision: 1 }));
    class CloudOptions {
      readonly userId = ids.user;
      readonly gameId = ids.game;
      readonly deviceId = ids.device;
      readonly tabId = ids.tab;
      readonly branchId = ids.branch;
      readonly buildId = ids.build;
      readonly fetch = fetch;
      readonly onlineTarget = new EventTarget();
      readonly encode = async () => new Uint8Array([1]);

      constructor(readonly outbox: Outbox) {}

      get baseUrl() {
        return 'https://app.test/api/v1';
      }
    }
    const client = new SaveClient(new CloudOptions(await Outbox.open(name)));
    clients.push(client);

    await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' });

    expect(fetch).toHaveBeenCalledWith(`https://app.test/api/v1/games/${ids.game}/saves/auto`, expect.anything());
  });

  it('keeps a local copy on 409 and leaves the cloud head untouched', async () => {
    const fetch = vi.fn(async () => Response.json({ headRevision: 7 }, { status: 409 }));
    const { client, outbox } = await setup(fetch as typeof globalThis.fetch);

    expect(await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' })).toEqual({
      state: 'conflict',
      headRevision: 7,
    });
    expect(await outbox.localCopies()).toEqual([
      expect.objectContaining({ slotId: 'auto', label: expect.stringContaining(`Copy from ${ids.device}`) }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('becomes read-only on 423 and keeps the pending local save', async () => {
    const fetch = vi.fn(async () => Response.json({ heldBy: 'device_other' }, { status: 423 }));
    const { client, outbox } = await setup(fetch as typeof globalThis.fetch);

    expect(await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' })).toEqual({
      state: 'read_only',
      heldBy: 'device_other',
    });
    expect(await outbox.pending()).toHaveLength(1);
  });

  it('reports quota exhaustion and keeps the local save without endlessly retrying it', async () => {
    const fetch = vi.fn(async () => Response.json({ error: 'save_quota_exceeded' }, { status: 413 }));
    const { client, outbox } = await setup(fetch as typeof globalThis.fetch);
    expect(await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' })).toEqual({
      state: 'quota',
    });
    expect(await outbox.pending()).toHaveLength(1);
    await client.drain(true);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('retries a queued upload when the browser comes online', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json({ revision: 1 }));
    const { client, onlineTarget } = await setup(fetch as typeof globalThis.fetch);

    expect(await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' })).toEqual({
      state: 'queued',
    });
    onlineTarget.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(client.state('auto')).toBe('saved_cloud'));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps queued saves for different games distinct', async () => {
    const name = `ogm-client-test-${crypto.randomUUID()}`;
    databases.push(name);
    const outbox = await Outbox.open(name);
    const fetch = vi.fn(async () => {
      throw new TypeError('offline');
    });
    const makeClient = (gameId: string) => {
      const client = new SaveClient({
        baseUrl: 'https://app.test/api/v1',
        userId: ids.user,
        gameId,
        deviceId: ids.device,
        tabId: ids.tab,
        branchId: ids.branch,
        buildId: ids.build,
        outbox,
        fetch: fetch as typeof globalThis.fetch,
        onlineTarget: new EventTarget(),
        encode: async (value) => new TextEncoder().encode(JSON.stringify(value)),
      });
      clients.push(client);
      return client;
    };
    const otherGame = 'g_01BX5ZZKBKACTAV9WEVGEMMVRZ';

    await makeClient(ids.game).put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'interval' });
    await makeClient(otherGame).put('auto', { saveSchemaVersion: 1, data: { hp: 4 }, reason: 'interval' });

    expect(await outbox.pending()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: ids.user, gameId: ids.game }),
        expect.objectContaining({ userId: ids.user, gameId: otherGame }),
      ]),
    );
    expect(await outbox.pending()).toHaveLength(2);
  });

  it('drains an outbox restored on launch', async () => {
    const name = `ogm-client-test-${crypto.randomUUID()}`;
    const first = await Outbox.open(name);
    await first.enqueue({
      key: `${ids.device}:9`,
      userId: ids.user,
      branchId: ids.branch,
      gameId: ids.game,
      slotId: 'auto',
      headers: { 'idempotency-key': `${ids.device}:9`, 'x-save-user': ids.user, 'x-save-branch': ids.branch },
      body: new Uint8Array([1, 2, 3]),
      attempts: 1,
      nextAttemptAt: Date.now() + 60_000,
      createdAt: 1,
    });
    first.close();
    const fetch = vi.fn(async () => Response.json({ revision: 1 }));
    const { client, outbox } = await setup(fetch as typeof globalThis.fetch, undefined, name);

    await client.start();
    expect(client.state('auto')).toBe('saved_cloud');
    expect(await outbox.pending()).toEqual([]);
  });

  it('migrates one predecessor schema once and uploads a migration revision', async () => {
    const oldSave = { saveSchemaVersion: 2, data: { hp: 3 } };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          slots: [
            {
              slotId: 'auto',
              headRevision: 7,
              status: 'needs_migration',
              olderCompatible: [7],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(oldSave), { headers: { 'x-save-revision': '7', 'x-save-schema': '2' } }),
      )
      .mockResolvedValueOnce(Response.json({ revision: 8 }));
    const { client } = await setup(fetch as typeof globalThis.fetch);
    const migrate = vi.fn(() => ({ saveSchemaVersion: 3, data: { hp: 4 } }));

    const result = await client.load('auto', { schema: 3, migratesFrom: 2, migrate });
    expect(migrate).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: 'needs_migration', revision: 8, save: { saveSchemaVersion: 3 } });
    expect(fetch.mock.calls[2]?.[1]).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({
          'if-match': '7',
          'x-save-reason': 'migration',
          'x-save-migrated-from': '7',
        }),
      }),
    );
  });

  it('rejects a newer schema returned after a stale slot list', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          slots: [{ slotId: 'auto', headRevision: 1, status: 'ok', olderCompatible: [] }],
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ saveSchemaVersion: 2, data: {} }), {
          headers: { 'x-save-revision': '2' },
        }),
      );
    const { client } = await setup(fetch as typeof globalThis.fetch);
    expect(await client.load('auto', { schema: 1 })).toEqual({
      status: 'incompatible_after_rollback',
      olderCompatible: [],
    });
  });

  it('does not migrate unsupported old saves', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        slots: [{ slotId: 'auto', headRevision: 4, status: 'unsupported_old', olderCompatible: [] }],
      }),
    );
    const { client } = await setup(fetch as typeof globalThis.fetch);
    const migrate = vi.fn();

    expect(await client.load('auto', { schema: 3, migratesFrom: 2, migrate })).toEqual({
      status: 'unsupported_old',
      olderCompatible: [],
    });
    expect(migrate).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('queues hidden bodies above 60 KB without a keepalive attempt', async () => {
    const fetch = vi.fn();
    const { client } = await setup(fetch as typeof globalThis.fetch, async () => new Uint8Array(60 * 1024 + 1));

    expect(
      await client.put('auto', { saveSchemaVersion: 1, data: { hp: 3 }, reason: 'hidden' }, { hidden: true }),
    ).toEqual({ state: 'queued' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('local save client', () => {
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
