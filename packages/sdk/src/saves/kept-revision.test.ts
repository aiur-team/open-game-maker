import 'fake-indexeddb/auto';

import { afterEach, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

/* Start over after an unreadable save (OGM #4302): saves name it until one is stored, so the server keeps it for good. */

const names: string[] = [];
afterEach(async () => {
  await Promise.all(names.splice(0).map((name) => Outbox.deleteDatabase(name)));
});

const scope = { userId: 'user', gameId: 'game', branchId: 'main' };
const offline = async (): Promise<Response> => {
  throw new TypeError('offline');
};

async function makeClient(fetch: typeof globalThis.fetch = offline, name = `ogm-kept-revision-${crypto.randomUUID()}`) {
  names.push(name);
  const outbox = await Outbox.open(name);
  const client = new SaveClient({
    ...scope,
    baseUrl: 'https://example.test/api/v1',
    deviceId: 'device',
    tabId: 'tab',
    buildId: 'build',
    outbox,
    fetch: vi.fn(fetch),
    onlineTarget: new EventTarget(),
    encode: async () => new Uint8Array([1]),
  });
  return { client, outbox, name };
}

const put = (client: SaveClient<unknown>, a: number, ifMatch = 3) =>
  client.put('auto', { saveSchemaVersion: 1, data: { a }, reason: 'interval' }, { ifMatch });

it('names the kept revision on every save until one is stored', async () => {
  const { client, outbox } = await makeClient();
  try {
    // An earlier offline save still waits, so the next ones queue behind it and fold into one.
    await put(client, 0);
    await client.keepRevision('auto', 3);
    for (const a of [1, 2, 3]) await put(client, a);
    const pending = await outbox.pending(scope);
    expect(pending.map((entry) => entry.headers['x-save-migrated-from'])).toEqual([undefined, '3']);
  } finally {
    client.dispose();
    outbox.close();
  }
});

it('still names it after a conflict and a reopen, and stops once a save naming it is stored', async () => {
  const sent: Array<string | null> = [];
  let answer = (): Response => Response.json({ headRevision: 9 }, { status: 409 });
  const fetch = async (_: unknown, init: RequestInit = {}) => {
    if (init.method !== 'PUT') throw new TypeError('offline');
    sent.push(new Headers(init.headers).get('x-save-migrated-from'));
    return answer();
  };
  const first = await makeClient(fetch);
  await first.client.keepRevision('auto', 3);
  expect((await put(first.client, 1)).state).toBe('conflict');
  first.client.dispose();
  first.outbox.close();

  // The page is opened again: only the copy the server refused remembers the revision to keep.
  const again = await makeClient(fetch, first.name);
  try {
    await again.client.start();
    for (const { key } of await again.client.conflictCopies('auto')) await again.client.discardConflict(key);
    answer = () => Response.json({ revision: 10 });
    expect((await put(again.client, 2, 9)).state).toBe('saved_cloud');
    expect((await put(again.client, 3, 10)).state).toBe('saved_cloud');
    expect(sent).toEqual(['3', '3', null]);
  } finally {
    again.client.dispose();
    again.outbox.close();
  }
});

it('saves without it once the server no longer has that revision', async () => {
  const sent: Array<string | null> = [];
  const { client, outbox } = await makeClient(async (_, init = {}) => {
    if (init.method === 'POST') return Response.json({ error: 'save_not_found' }, { status: 404 });
    const kept = new Headers(init.headers).get('x-save-migrated-from');
    sent.push(kept);
    return kept ? Response.json({ error: 'invalid_save' }, { status: 422 }) : Response.json({ revision: 4 });
  });
  try {
    await client.keepRevision('auto', 3);
    await put(client, 1);
    await vi.waitFor(async () => expect(await outbox.pending(scope)).toHaveLength(0));
    expect(sent).toEqual(['3', null]);
    expect(client.state('auto')).not.toBe('invalid');
  } finally {
    client.dispose();
    outbox.close();
  }
});

it('asks the server to keep it first, and asks again before the next upload until it answers (#4326)', async () => {
  const sent: string[] = [];
  let online = false;
  const { client, outbox } = await makeClient(async (url, init = {}) => {
    if (!online) throw new TypeError('offline');
    sent.push(`${init.method} ${String(url).replace('https://example.test/api/v1', '')}`);
    return Response.json(init.method === 'POST' ? { kept: true } : { revision: 4 });
  });
  try {
    await client.keepRevision('auto', 3);
    await put(client, 1);
    expect(sent).toEqual([]);
    online = true;
    await client.drain(true);
    expect(sent).toEqual(['POST /games/game/saves/auto/revisions/3/keep', 'PUT /games/game/saves/auto']);
    // Answered once: it is not asked again.
    await put(client, 2, 4);
    expect(sent.filter((request) => request.startsWith('POST'))).toHaveLength(1);
  } finally {
    client.dispose();
    outbox.close();
  }
});

it('stops asking once the server refuses for good, but keeps asking after a rate limit', async () => {
  const keeps: number[] = [];
  let status = 429;
  const { client, outbox } = await makeClient(async (_, init = {}) => {
    if (init.method === 'POST') {
      keeps.push(status);
      return Response.json({}, { status });
    }
    return Response.json({ revision: 4 });
  });
  try {
    await client.keepRevision('auto', 3);
    status = 409;
    await client.drain(true);
    await client.drain(true);
    expect(keeps).toEqual([429, 409]);
  } finally {
    client.dispose();
    outbox.close();
  }
});

it('ignores a slot that never had a cloud revision', async () => {
  const { client, outbox } = await makeClient();
  try {
    await client.keepRevision('auto', undefined);
    await put(client, 0, 0);
    expect((await outbox.pending(scope))[0]?.headers['x-save-migrated-from']).toBeUndefined();
  } finally {
    client.dispose();
    outbox.close();
  }
});
