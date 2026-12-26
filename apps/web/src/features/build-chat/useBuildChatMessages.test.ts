import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { postChatText } from './useBuildChatMessages';

/** The key of every message the server got, and whether its answers get lost. */
let keys: (string | null)[];
let lost: boolean;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  keys = [];
  lost = true;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('idempotency-key'));
    if (lost) throw new TypeError('Failed to fetch');
    return Response.json({ id: `m_${keys.at(-1)}` });
  });
});
afterEach(async () => {
  lost = false;
  await postChatText('j_1', 'the end of the test');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const send = (text = 'Make it red', job = 'j_1', files?: string[]) =>
  postChatText(job, text, files).catch(() => undefined);

it('sends a message again with its key until there is an answer, however often it gets lost', async () => {
  await send();
  await send();
  lost = false;
  await send();
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(new Set(keys).size).toBe(1);
  // The same words after that are a new message.
  await send();
  expect(new Set(keys).size).toBe(2);
});

it('keeps the key of an unsent message while another one is sent', async () => {
  await send();
  await send('Make it blue');
  await send();
  expect(keys[2]).toBe(keys[0]);
});

it.each<[string, () => Promise<unknown>]>([
  ['other words', () => send('Make it blue')],
  ['another chat', () => send('Make it red', 'j_2')],
  ['another file', () => send('Make it red', 'j_1', ['file_2'])],
])('gives a message with %s its own key', async (_what, other) => {
  await send();
  await other();
  expect(new Set(keys).size).toBe(2);
});

it('takes the same words much later for a new message', async () => {
  await send('yes');
  vi.advanceTimersByTime(11 * 60_000);
  await send('yes');
  expect(new Set(keys).size).toBe(2);
});
