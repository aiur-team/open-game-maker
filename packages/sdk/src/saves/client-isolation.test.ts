import 'fake-indexeddb/auto';

import { afterEach, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

const name = `save-isolation-${crypto.randomUUID()}`;
const clients: SaveClient<unknown>[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.dispose();
  await Outbox.deleteDatabase(name);
  localStorage.clear();
});

it('never drains a different account or game and binds each upload to its account', async () => {
  const outbox = await Outbox.open(name);
  const fetch = vi.fn(async (...args: [RequestInfo | URL, RequestInit?]) => {
    void args;
    throw new TypeError('offline');
  });
  const makeClient = (userId: string, gameId: string, branchId = 'branch_one') => {
    const client = new SaveClient({
      baseUrl: '/api/v1',
      userId,
      gameId,
      deviceId: 'device_one',
      tabId: 'tab_one',
      branchId,
      buildId: 'build_one',
      outbox,
      fetch: fetch as typeof globalThis.fetch,
      onlineTarget: new EventTarget(),
      encode: async () => new Uint8Array([1]),
    });
    clients.push(client);
    return client;
  };
  const first = makeClient('user_one', 'game_one');
  await first.put('auto', { saveSchemaVersion: 1, data: {}, reason: 'interval' });
  const second = makeClient('user_two', 'game_one');
  const otherGame = makeClient('user_one', 'game_two');
  const otherBranch = makeClient('user_one', 'game_one', 'branch_two');
  fetch.mockClear();
  await second.start();
  await otherGame.start();
  await otherBranch.start();
  expect(fetch).not.toHaveBeenCalled();
  await first.start();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      headers: expect.objectContaining({ 'x-save-user': 'user_one' }),
    }),
  );
  expect(await outbox.pending()).toEqual([expect.objectContaining({ userId: 'user_one', gameId: 'game_one' })]);
});
