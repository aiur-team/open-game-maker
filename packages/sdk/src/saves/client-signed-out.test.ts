import 'fake-indexeddb/auto';

import { afterEach, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

const id = (prefix: string) => `${prefix}_01ARZ3NDEKTSV4RRFFQ69G5FAV`;
const database = `ogm-signed-out-test-${crypto.randomUUID()}`;
const save = (value: number) => ({ saveSchemaVersion: 1, data: { value }, reason: 'interval' as const });

afterEach(() => vi.useRealTimers());

/** A server that knows the player until `signedIn` is false. */
async function play() {
  const server = { signedIn: true, asked: [] as string[], stored: 0 };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    server.asked.push(String(url).split('/saves/')[1]!);
    if (!server.signedIn) return Response.json({ error: 'unauthenticated' }, { status: 401 });
    if (init?.method === 'PUT') return Response.json({ revision: ++server.stored });
    return Response.json({ expiresAt: 'later' });
  });
  const network = new EventTarget();
  const onSignedOut = vi.fn();
  const client = new SaveClient({
    baseUrl: 'https://app.test/api/v1',
    userId: id('u'),
    gameId: id('g'),
    deviceId: id('device'),
    tabId: id('tab'),
    branchId: id('b'),
    buildId: id('build'),
    outbox: await Outbox.open(database),
    fetch,
    onlineTarget: network,
    onSignedOut,
  });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  await client.lease();
  return { client, network, onSignedOut, server };
}

it('keeps the saves and stops asking while nobody is signed in, then sends them after a new sign-in', async () => {
  const { client, onSignedOut, server } = await play();
  try {
    server.signedIn = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(onSignedOut).toHaveBeenCalledTimes(1);

    server.asked.length = 0;
    await client.put('auto', save(1), { durableOnly: true });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await client.put('auto', save(2), { durableOnly: true });
    await client.drain(true);
    expect(server.asked).toEqual([]);
    expect((await client.loadLocal('auto'))?.save.data).toEqual({ value: 2 });

    server.signedIn = true;
    await client.lease(true);
    expect(server.stored).toBeGreaterThan(0);
    expect((await client.loadLocal('auto'))?.state).toBe('cached');

    // The next sign-in that ends is news again.
    server.signedIn = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(onSignedOut).toHaveBeenCalledTimes(2);
  } finally {
    client.dispose();
    await Outbox.deleteDatabase(database);
  }
});

it('asks again when the network returns, and once in ten minutes', async () => {
  const { client, network, server } = await play();
  try {
    server.signedIn = false;
    await vi.advanceTimersByTimeAsync(15_000);
    server.asked.length = 0;
    network.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(server.asked).toHaveLength(1));

    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(server.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(server.asked).toHaveLength(2);
  } finally {
    client.dispose();
    await Outbox.deleteDatabase(database);
  }
});
