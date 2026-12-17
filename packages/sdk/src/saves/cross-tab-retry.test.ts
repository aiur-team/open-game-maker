import 'fake-indexeddb/auto';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

it.each(['offline', 'lease', 'conflict', 'quota', 'invalid', 'unauth'] as const)(
  'does not restore an acknowledged snapshot after a late %s response in another tab',
  async (failure) => {
    const name = `save-late-response-${crypto.randomUUID()}`;
    const options = {
      baseUrl: '/api/v1',
      userId: 'u_one',
      gameId: 'g_one',
      deviceId: 'device_one',
      branchId: 'b_one',
      buildId: 'build_one',
      onlineTarget: new EventTarget(),
      encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
    };
    const seed = new SaveClient({
      ...options,
      tabId: 'seed',
      outbox: await Outbox.open(name),
      fetch: async () => {
        throw new TypeError('offline');
      },
    });
    await seed.put('auto', { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' });
    seed.dispose();

    let markStarted!: () => void;
    let finish!: (response: Response) => void;
    let fail!: (error: Error) => void;
    const started = new Promise<void>((resolve) => (markStarted = resolve));
    const delayed = new Promise<Response>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const slow = new SaveClient({
      ...options,
      tabId: 'slow',
      outbox: await Outbox.open(name),
      fetch: async () => {
        markStarted();
        return delayed;
      },
    });
    let revision = 0;
    const fast = new SaveClient({
      ...options,
      tabId: 'fast',
      outbox: await Outbox.open(name),
      fetch: async () => Response.json({ revision: ++revision }),
    });
    const slowDrain = slow.drain(true);
    await started;
    await fast.drain(true);
    fast.adoptRevision('auto', 1);
    await fast.put('auto', { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' });

    if (failure === 'offline') fail(new TypeError('connection lost'));
    else if (failure === 'lease') finish(Response.json({ heldBy: 'other' }, { status: 423 }));
    else if (failure === 'conflict') finish(Response.json({ headRevision: 1 }, { status: 409 }));
    else finish(new Response(null, { status: failure === 'quota' ? 413 : failure === 'invalid' ? 422 : 403 }));
    await slowDrain;

    const inspection = await Outbox.open(name);
    expect(await inspection.pending()).toEqual([]);
    expect((await inspection.localCopies()).filter((copy) => copy.kind !== 'cache')).toEqual([]);
    expect((await fast.loadLocal('auto'))?.save.data).toEqual({ n: 2 });
    expect(['quota', 'invalid', 'read_only']).not.toContain(slow.state('auto'));
    inspection.close();
    slow.dispose();
    fast.dispose();
    await Outbox.deleteDatabase(name);
  },
);

it('retries a newer queued save after another tab acknowledges the previously blocked entry', async () => {
  const name = `save-block-cleared-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let online = false;
  const fetch = vi.fn(async () => {
    if (!online) throw new TypeError('offline');
    return Response.json({ revision: 2 });
  });
  const common = {
    baseUrl: '/api/v1',
    userId: 'user',
    gameId: 'game',
    deviceId: 'device',
    tabId: 'tab',
    branchId: 'main',
    buildId: 'build',
    outbox,
    onlineTarget: new EventTarget(),
    encode: async (value: unknown) => new Uint8Array(gzipSync(JSON.stringify(value))),
  };
  const producer = new SaveClient({ ...common, fetch });
  await producer.put('auto', { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' });
  await producer.put('auto', { saveSchemaVersion: 1, data: { n: 2 }, reason: 'checkpoint' });
  const slow = new SaveClient({
    ...common,
    fetch: vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 413 }))
      .mockImplementation(fetch),
  });
  await slow.drain(true);
  expect(slow.state('auto')).toBe('quota');
  const [first] = await outbox.pending();
  await outbox.acknowledge(first!, 1);
  online = true;
  await slow.drain(true);
  expect(await outbox.pending()).toEqual([]);
  producer.dispose();
  slow.dispose();
  await Outbox.deleteDatabase(name);
});
