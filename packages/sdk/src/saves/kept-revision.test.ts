import 'fake-indexeddb/auto';

import { afterEach, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

/* Start over after an unreadable save (OGM #4302): the next save names it, so the server keeps it for good. */

const names: string[] = [];
afterEach(async () => {
  await Promise.all(names.splice(0).map((name) => Outbox.deleteDatabase(name)));
});

const scope = { userId: 'user', gameId: 'game', branchId: 'main' };

async function offlineClient() {
  const name = `ogm-kept-revision-${crypto.randomUUID()}`;
  names.push(name);
  const outbox = await Outbox.open(name);
  const client = new SaveClient({
    ...scope,
    baseUrl: 'https://example.test/api/v1',
    deviceId: 'device',
    tabId: 'tab',
    buildId: 'build',
    outbox,
    fetch: vi.fn(async () => {
      throw new TypeError('offline');
    }),
    onlineTarget: new EventTarget(),
    encode: async () => new Uint8Array([1]),
  });
  return { client, outbox };
}

it('names the kept revision on the next save only, whatever its reason', async () => {
  const { client, outbox } = await offlineClient();
  try {
    // An earlier offline save still waits, so the next ones queue behind it and a later one may replace them.
    await client.put('auto', { saveSchemaVersion: 1, data: { a: 0 }, reason: 'interval' }, { ifMatch: 3 });
    client.keepRevision('auto', 3);
    for (const a of [1, 2, 3])
      await client.put('auto', { saveSchemaVersion: 1, data: { a }, reason: 'interval' }, { ifMatch: 3 });
    const pending = await outbox.pending(scope);
    // The save that names it is never folded into a later one before it is sent.
    expect(pending.map((entry) => entry.headers['x-save-migrated-from'])).toEqual([undefined, '3', undefined]);
  } finally {
    client.dispose();
    outbox.close();
  }
});

it('ignores a slot that never had a cloud revision', async () => {
  const { client, outbox } = await offlineClient();
  try {
    client.keepRevision('auto', undefined);
    await client.put('auto', { saveSchemaVersion: 1, data: {}, reason: 'interval' }, { ifMatch: 0 });
    expect((await outbox.pending(scope))[0]?.headers['x-save-migrated-from']).toBeUndefined();
  } finally {
    client.dispose();
    outbox.close();
  }
});
