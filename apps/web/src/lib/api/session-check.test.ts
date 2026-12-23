import { afterEach, expect, it, vi } from 'vitest';

import { authFetch, SESSION_RETRY_MS } from './auth';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ask = () =>
  authFetch('/auth/get-session', { method: 'GET' }).then(
    ({ status }) => status,
    () => 'no answer',
  );

it.each<[string, () => Promise<Response>, unknown]>([
  ['is lost', () => Promise.reject(new TypeError('Load failed')), 'no answer'],
  ['is cut off by the browser', () => Promise.reject(new DOMException('aborted', 'AbortError')), 'no answer'],
  ['meets a server error', async () => new Response('', { status: 502 }), 502],
])('asks once more who is signed in when the question %s', async (_, failure, inTheEnd) => {
  vi.useFakeTimers();
  const fetch = vi.fn(failure).mockImplementationOnce(failure).mockResolvedValueOnce(Response.json(null));
  vi.stubGlobal('fetch', fetch);
  const answer = ask();
  await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS - 1);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await answer).toBe(200);

  fetch.mockClear();
  const none = ask();
  await vi.advanceTimersByTimeAsync(SESSION_RETRY_MS * 5);
  expect(await none).toBe(inTheEnd);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('asks only once when there is an answer, and never repeats a change', async () => {
  const fetch = vi.fn(async () => new Response('', { status: 401 }));
  vi.stubGlobal('fetch', fetch);
  expect(await ask()).toBe(401);
  expect(fetch).toHaveBeenCalledTimes(1);

  fetch.mockImplementation(async () => new Response('', { status: 502 }));
  expect((await authFetch('/auth/get-session', { method: 'POST' })).status).toBe(502);
  expect((await authFetch('/auth/sign-out', { method: 'POST' })).status).toBe(502);
  expect(fetch).toHaveBeenCalledTimes(3);
});
