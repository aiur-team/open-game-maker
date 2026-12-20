import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { cdnKey, readCdnBlob } from './asset-cdn-read.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const read = (size?: number, signal = new AbortController().signal) =>
  readCdnBlob('https://cdn.example.test/x.png', { hash: sha('hello'), maxBytes: 64, size }, signal, () => undefined);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('sends only binary shared blobs to the CDN; text the games host may rewrite stays on the NUC', () => {
  const hash = sha('x');
  expect(cdnKey(`a/${hash}.png`)).toBe(`${hash}.png`);
  for (const path of [`a/${hash}.js`, `a/${hash}.svg`, `a/${hash}.json`, `assets/${hash}.png`, `a/${hash}.png/x`])
    expect(cdnKey(path)).toBeUndefined();
});

// Every rejection here is a fallback to the NUC: the frame must never get bytes that are not the planned file.
it('keeps only the planned bytes: same-length wrong bytes, a wrong size and an oversized body are all refused', async () => {
  const serve = (body: string, headers: Record<string, string> = {}) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { headers })),
    );
  serve('hello', { 'content-type': 'image/png' });
  expect(await read(5)).toEqual({ body: new TextEncoder().encode('hello').buffer, type: 'image/png' });
  serve('jello');
  expect(await read(5)).toBeNull();
  serve('hello!');
  expect(await read(5)).toBeNull();
  serve('hello', { 'content-length': '65' });
  expect(await read()).toBeNull();
  serve('x'.repeat(65));
  expect(await read()).toBeNull();
});

it('gives up on a CDN that sends nothing for 8 s, so the request still has time for the NUC', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error()))),
    ),
  );
  const result = read(5);
  await vi.advanceTimersByTimeAsync(7_999);
  let settled = false;
  void result.then(() => (settled = true));
  await Promise.resolve();
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBeNull();
});

it('gives up on a CDN that trickles bytes slower than 32 KB/s overall', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      let sent = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          // One byte every 4 s: never idle for 8 s, never done.
          pull: (controller) =>
            new Promise<void>((resolve) =>
              setTimeout(() => (controller.enqueue(new Uint8Array([sent++ % 256])), resolve()), 4_000),
            ),
        }),
      );
    }),
  );
  const result = read();
  await vi.advanceTimersByTimeAsync(8_002);
  expect(await result).toBeNull();
});
