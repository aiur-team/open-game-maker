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

/** A CDN that sends `bytes` of the body every `everyMs`. */
function serveSlowly(body: Uint8Array<ArrayBuffer>, bytes: number, everyMs: number) {
  vi.useFakeTimers();
  let sent = 0;
  const pull = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    controller.enqueue(body.slice(sent, (sent += bytes)));
    if (sent >= body.length) controller.close();
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new ReadableStream({ pull }))),
  );
}

// At 480 kbit/s four files of 560 KB were all refused: each got 15 KB/s, and the limit was 32 KB/s for a whole file (#3800).
it('finishes a slow but steady download, however long it takes', async () => {
  const body = new Uint8Array(1_000_000).fill(7);
  serveSlowly(body, 5_000, 1_000);
  const hash = createHash('sha256').update(body).digest('hex');
  const want = { hash, maxBytes: body.length, size: body.length };
  const result = readCdnBlob('https://cdn.example.test/x.gba', want, new AbortController().signal, () => undefined);
  await vi.advanceTimersByTimeAsync(200_000);
  expect((await result)?.body.byteLength).toBe(body.length);
});

it('gives up on a CDN that only drips, even in a large file', async () => {
  serveSlowly(new Uint8Array(1_000), 1, 4_000);
  const want = { hash: sha('hello'), maxBytes: 128 * 1024 * 1024 };
  const result = readCdnBlob('https://cdn.example.test/x.glb', want, new AbortController().signal, () => undefined);
  // The first byte after four seconds may be the start of a slow download, so eight more are left.
  await vi.advanceTimersByTimeAsync(12_000);
  expect(await result).toBeNull();
});
