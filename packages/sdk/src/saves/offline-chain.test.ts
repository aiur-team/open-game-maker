import 'fake-indexeddb/auto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

it('uploads consecutive offline saves from the same tab in order after reconnecting', async () => {
  const name = `save-chain-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let online = false;
  let head = 0;
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const headers = init?.headers as Record<string, string>;
    if (Number(headers['if-match']) !== head) return Response.json({ headRevision: head }, { status: 409 });
    return Response.json({ revision: ++head });
  });
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value) => new TextEncoder().encode(JSON.stringify(value)),
  });
  expect((await client.put('auto', { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' })).state).toBe(
    'queued',
  );
  expect((await client.put('auto', { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' })).state).toBe(
    'queued',
  );
  expect(await outbox.pending()).toHaveLength(2);
  online = true;
  await client.drain(true);
  expect(head).toBe(2);
  expect(await outbox.pending()).toEqual([]);
  expect((await outbox.localCopies()).filter((copy) => copy.kind !== 'cache')).toEqual([]);
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('continues the explicitly restored offline chain after a reload creates a new tab', async () => {
  const name = `save-resumed-chain-${crypto.randomUUID()}`;
  let online = false;
  let head = 0;
  const uploaded: number[] = [];
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const headers = init?.headers as Record<string, string>;
    if (Number(headers['if-match']) !== head) return Response.json({ headRevision: head }, { status: 409 });
    const data = JSON.parse(gunzipSync(Buffer.from(init?.body as ArrayBuffer)).toString());
    uploaded.push(data.data.n);
    return Response.json({ revision: ++head });
  });
  const common = {
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    branchId: 'b_one',
    buildId: 'build_one',
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
  };
  const first = new SaveClient({ ...common, tabId: 'tab_old', outbox: await Outbox.open(name) });
  await first.put('auto', { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' });
  first.dispose();
  const box = await Outbox.open(name);
  const second = new SaveClient({ ...common, tabId: 'tab_new', outbox: box });
  const restored = await second.loadLocal('auto');
  expect(restored?.save.data).toEqual({ n: 1 });
  await second.confirmLocal('auto', restored!.save);
  await second.put('auto', { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' });
  online = true;
  await second.drain(true);
  expect(uploaded).toEqual([1, 2]);
  expect(await second.conflictCopies('auto')).toEqual([]);
  second.dispose();
  await Outbox.deleteDatabase(name);
});

it.each(['before the next save', 'while the next save is queued'])(
  'continues a confirmed local snapshot replayed by another tab %s',
  async (timing) => {
    const name = `save-cross-tab-ack-${crypto.randomUUID()}`;
    const outbox = await Outbox.open(name);
    let online = false;
    let head = 0;
    const expected: number[] = [];
    const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
      if (!online) throw new TypeError('offline');
      const revision = Number((init?.headers as Record<string, string>)['if-match']);
      expected.push(revision);
      if (revision !== head) return Response.json({ headRevision: head }, { status: 409 });
      return Response.json({ revision: ++head });
    });
    const options = {
      baseUrl: '/api/v1',
      userId: 'u_one',
      gameId: 'g_one',
      deviceId: 'device_one',
      branchId: 'b_one',
      buildId: 'build_one',
      fetch: fetch as typeof globalThis.fetch,
      onlineTarget: new EventTarget(),
      encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
    };
    const producer = new SaveClient({ ...options, tabId: 'old', outbox });
    const first = { saveSchemaVersion: 1, data: { n: 1 } };
    await producer.put('auto', { ...first, reason: 'checkpoint' });
    const readerOutbox = new Proxy(outbox, {
      get(target, property) {
        if (property === 'queue' && timing === 'while the next save is queued')
          return async (...args: Parameters<Outbox['queue']>) => {
            await producer.drain(true);
            return target.queue(...args);
          };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const reader = new SaveClient({ ...options, tabId: 'new', outbox: readerOutbox });
    await reader.confirmLocal('auto', first);
    online = true;
    if (timing === 'before the next save') {
      await producer.drain(true);
      const cached = (await outbox.localCopies()).find((copy) => copy.kind === 'cache')!;
      await outbox.cacheSnapshot({ ...cached, sourceKey: undefined });
    }
    expect(
      await reader.put(
        'auto',
        { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' },
        { ifMatch: 0, advanceOwnHead: true },
      ),
    ).toEqual({ state: 'saved_cloud', revision: 2 });
    expect(expected).toEqual([0, 1]);
    expect(await reader.conflictCopies('auto')).toEqual([]);
    producer.dispose();
    reader.dispose();
    await Outbox.deleteDatabase(name);
  },
);

it('does not use the acknowledged lineage of a different local snapshot after restoring again', async () => {
  const name = `save-switch-lineage-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let online = false;
  let head = 0;
  const expected: number[] = [];
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const revision = Number((init?.headers as Record<string, string>)['if-match']);
    expected.push(revision);
    if (revision !== head) return Response.json({ headRevision: head }, { status: 409 });
    return Response.json({ revision: ++head });
  });
  const options = {
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
  };
  const first = new SaveClient({ ...options, tabId: 'first' });
  const reader = new SaveClient({ ...options, tabId: 'reader' });
  const other = new SaveClient({ ...options, tabId: 'other' });
  const one = { saveSchemaVersion: 1, data: { player: 'one' } };
  const two = { saveSchemaVersion: 1, data: { player: 'two' } };
  await first.put('auto', { ...one, reason: 'checkpoint' });
  await reader.confirmLocal('auto', one);
  online = true;
  await first.drain(true);
  online = false;
  await other.put('auto', { ...two, reason: 'checkpoint' });
  await reader.confirmLocal('auto', two);
  online = true;
  await other.drain(true);
  expect(
    await reader.put(
      'auto',
      { saveSchemaVersion: 1, data: { player: 'two-continued' }, reason: 'checkpoint' },
      { ifMatch: 0, advanceOwnHead: true },
    ),
  ).toEqual({ state: 'conflict', headRevision: 1 });
  expect(expected).toEqual([0, 0, 0]);
  expect(head).toBe(1);
  first.dispose();
  reader.dispose();
  other.dispose();
  await Outbox.deleteDatabase(name);
});

it('retains an acknowledged cloud save for a later offline launch', async () => {
  const name = `save-cloud-cache-${crypto.randomUUID()}`;
  const common = {
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    branchId: 'b_one',
    buildId: 'build_one',
    fetch: vi.fn(async () => Response.json({ revision: 3 })) as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
  };
  const first = new SaveClient({ ...common, tabId: 'tab_old', outbox: await Outbox.open(name) });
  expect((await first.put('auto', { saveSchemaVersion: 1, data: { n: 3 }, reason: 'checkpoint' })).state).toBe(
    'saved_cloud',
  );
  first.dispose();
  const second = new SaveClient({ ...common, tabId: 'tab_new', outbox: await Outbox.open(name) });
  expect(await second.loadLocal('auto')).toEqual({
    state: 'cached',
    headRevision: 3,
    save: { saveSchemaVersion: 1, data: { n: 3 } },
  });
  second.dispose();
  await Outbox.deleteDatabase(name);
});

it('can reopen a compressible legacy JSON save larger than the binary bundle limit', async () => {
  const name = `save-large-json-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: vi.fn() as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value) => new Uint8Array(gzipSync(JSON.stringify(value))),
  });
  const text = 'a'.repeat(9 * 1024 * 1024);
  await client.cacheCloud('auto', { saveSchemaVersion: 1, data: { text } }, 1);
  const local = await client.loadLocal('auto');
  expect((local?.save.data as { text: string }).text.length).toBe(text.length);
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('retries automatically after a competing play lease expires', async () => {
  const name = `save-lease-retry-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ heldBy: 'another' }, { status: 423 }))
    .mockResolvedValueOnce(Response.json({ revision: 1 }));
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    leaseRetryMs: 20,
    encode: async (value) => new Uint8Array(gzipSync(JSON.stringify(value))),
  });
  expect((await client.put('auto', { saveSchemaVersion: 1, data: {}, reason: 'checkpoint' })).state).toBe('read_only');
  await vi.waitFor(() => expect(client.state('auto')).toBe('saved_cloud'));
  expect(await outbox.pending()).toEqual([]);
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('bounds a stalled upload and retains its local snapshot for retry', async () => {
  const name = `save-timeout-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: (() => new Promise(() => undefined)) as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    requestTimeoutMs: 20,
    encode: async (value) => new Uint8Array(gzipSync(JSON.stringify(value))),
  });
  expect((await client.put('auto', { saveSchemaVersion: 1, data: { n: 5 }, reason: 'checkpoint' })).state).toBe(
    'queued',
  );
  expect((await client.loadLocal('auto'))?.save.data).toEqual({ n: 5 });
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('does not overwrite an unseen cloud head merely because a newer list mentions it', async () => {
  const name = `save-unseen-head-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    return Number(headers['if-match']) === 2
      ? Response.json({ revision: 3 })
      : Response.json({ headRevision: 2 }, { status: 409 });
  });
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value) => new Uint8Array(gzipSync(JSON.stringify(value))),
  });
  await client.cacheCloud('auto', { saveSchemaVersion: 1, data: { level: 1 } }, 1);
  expect(
    (
      await client.put(
        'auto',
        { saveSchemaVersion: 1, data: { level: 2 }, reason: 'checkpoint' },
        { ifMatch: 2, advanceOwnHead: true },
      )
    ).state,
  ).toBe('conflict');
  expect((fetch.mock.calls[0]?.[1]?.headers as Record<string, string>)['if-match']).toBe('1');
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('does not adopt a local snapshot just because it was inspected', async () => {
  const name = `save-inspection-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    return Number(headers['if-match']) === 1
      ? Response.json({ revision: 2 })
      : Response.json({ headRevision: 1 }, { status: 409 });
  });
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value) => new Uint8Array(gzipSync(JSON.stringify(value))),
  });
  await client.cacheCloud('auto', { saveSchemaVersion: 1, data: { n: 1 } }, 1);
  client.protectUnversioned('auto');
  await client.loadLocal('auto');
  await expect(client.confirmLocal('auto', { saveSchemaVersion: 1, data: { n: 9 } })).rejects.toThrow(
    'local save changed',
  );
  expect(
    (
      await client.put(
        'auto',
        { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' },
        { ifMatch: 1, advanceOwnHead: true },
      )
    ).state,
  ).toBe('conflict');
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('does not adopt another tab’s acknowledged snapshot while replaying the shared outbox', async () => {
  const name = `save-other-tab-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let online = false;
  let head = 1;
  const expected: number[] = [];
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const revision = Number((init?.headers as Record<string, string>)['if-match']);
    expected.push(revision);
    if (revision !== head) return Response.json({ headRevision: head }, { status: 409 });
    return Response.json({ revision: ++head });
  });
  const options = {
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    branchId: 'b_one',
    buildId: 'build_one',
    outbox,
    fetch: fetch as typeof globalThis.fetch,
    onlineTarget: new EventTarget(),
    encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
  };
  const first = new SaveClient({ ...options, tabId: 'tab_a' });
  const other = new SaveClient({ ...options, tabId: 'tab_b' });
  first.adoptRevision('auto', 1);
  other.adoptRevision('auto', 1);
  await other.put('auto', { saveSchemaVersion: 1, data: { player: 'b' }, reason: 'checkpoint' });
  online = true;
  await first.drain(true);
  expect(
    (
      await first.put(
        'auto',
        { saveSchemaVersion: 1, data: { player: 'a' }, reason: 'checkpoint' },
        { ifMatch: 2, advanceOwnHead: true },
      )
    ).state,
  ).toBe('conflict');
  expect(expected).toEqual([1, 1]);
  first.dispose();
  other.dispose();
  await Outbox.deleteDatabase(name);
});
