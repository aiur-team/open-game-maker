import 'fake-indexeddb/auto';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

it('finishes an in-flight local encode before closing the outbox', async () => {
  const name = `save-dispose-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let finish!: (bytes: Uint8Array) => void;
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
    encode: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const pending = client.put(
    'auto',
    { saveSchemaVersion: 1, data: { n: 7 }, reason: 'interval' },
    { durableOnly: true },
  );
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  client.dispose();
  finish(new Uint8Array(gzipSync(JSON.stringify({ saveSchemaVersion: 1, data: { n: 7 } }))));
  expect((await pending).state).toBe('saved_local');
  const reopened = await Outbox.open(name);
  expect(await reopened.pending()).toHaveLength(1);
  reopened.close();
  await Outbox.deleteDatabase(name);
});
