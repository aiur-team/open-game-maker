import 'fake-indexeddb/auto';

import { afterEach, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

const id = (prefix: string) => `${prefix}_01ARZ3NDEKTSV4RRFFQ69G5FAV`;
const database = `ogm-heartbeat-test-${crypto.randomUUID()}`;

afterEach(() => vi.useRealTimers());

// An unread body leaves the request open in Chromium, so a page playing a game never reached network idle.
it('reads the body of every lease and heartbeat answer', async () => {
  const answers: Response[] = [];
  const answer = (response: Response) => (answers.push(response), response);
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => answer(Response.json({ expiresAt: 'later' })))
    .mockImplementationOnce(async () => answer(Response.json({ expiresAt: 'later' })))
    .mockImplementationOnce(async () => answer(Response.json({ expiresAt: 'later' })))
    .mockImplementationOnce(async () => answer(Response.json({ heldBy: 'other' }, { status: 423 })))
    .mockImplementationOnce(async () => answer(Response.json({ heldBy: 'other' }, { status: 409 })));
  const outbox = await Outbox.open(database);
  const client = new SaveClient({
    baseUrl: 'https://app.test/api/v1',
    userId: id('u'),
    gameId: id('g'),
    deviceId: id('device'),
    tabId: id('tab'),
    branchId: id('b'),
    buildId: id('build'),
    outbox,
    fetch,
    onlineTarget: new EventTarget(),
    encode: async (value) => new TextEncoder().encode(JSON.stringify(value)),
  });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await client.lease();
    await vi.advanceTimersByTimeAsync(30_000);
    const beats = fetch.mock.calls.flatMap((call, index) =>
      String(call[0]).endsWith('/lease/heartbeat') ? [answers[index]!] : [],
    );
    expect(beats.map((response) => response.status)).toEqual([200, 423]);
    expect(beats.every((response) => response.bodyUsed)).toBe(true);
    // The refused heartbeat asks for the lease again, and that refusal is read as well.
    expect(answers[3]?.status).toBe(409);
    expect(answers.every((response) => response.bodyUsed)).toBe(true);
  } finally {
    client.dispose();
    await Outbox.deleteDatabase(database);
  }
});
