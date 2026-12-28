import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { warmTrailers } from './warmTrailers';

let count = 0;
/** Each test has trailers of its own: one that was fetched is not fetched again. */
const trailer = () => `https://games.example.test/card/${String((count += 1)).padStart(64, '0')}.mp4?t=pass`;
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

function connection(value: object | undefined) {
  Object.defineProperty(navigator, 'connection', { value, configurable: true });
}

beforeEach(() => {
  fetched.mockReset().mockImplementation(async () => new Response('part', { status: 206 }));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.unstubAllGlobals();
  connection(undefined);
});

it('fetches the first part of one trailer after the other, each once', async () => {
  const urls = [trailer(), trailer()];
  let running = 0;
  fetched.mockImplementation(async () => {
    running += 1;
    expect(running).toBe(1);
    await Promise.resolve();
    running -= 1;
    return new Response('part', { status: 206 });
  });
  await warmTrailers(urls, new AbortController().signal);
  await warmTrailers(urls, new AbortController().signal);
  expect(fetched.mock.calls.map(([url]) => url)).toEqual(urls);
  expect(fetched.mock.calls[0]![1].headers).toEqual({ range: 'bytes=0-1048575' });
});

it.each([
  ['data saver', { saveData: true, effectiveType: '4g' }],
  ['a slow connection', { effectiveType: '3g' }],
])('fetches nothing on %s', async (_name, value) => {
  connection(value);
  await warmTrailers([trailer()], new AbortController().signal);
  expect(fetched).not.toHaveBeenCalled();
});

it('stops when a game starts, and goes on with the rest later', async () => {
  const urls = [trailer(), trailer()];
  const stop = new AbortController();
  fetched.mockImplementationOnce(async () => {
    stop.abort();
    throw new DOMException('stopped', 'AbortError');
  });
  await warmTrailers(urls, stop.signal);
  expect(fetched).toHaveBeenCalledTimes(1);
  await warmTrailers(urls, new AbortController().signal);
  expect(fetched).toHaveBeenCalledTimes(3);
});

it("leaves a trailer on the host's own line alone", async () => {
  await warmTrailers(
    ['https://host.example.test/m/g/b/pass/media/trailer-landscape.mp4'],
    new AbortController().signal,
  );
  expect(fetched).not.toHaveBeenCalled();
});
