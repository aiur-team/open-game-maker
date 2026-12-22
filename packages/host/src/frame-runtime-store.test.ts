import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { serveFrameRuntime } from './frame-runtime-store.js';

const games = 'https://games.example.test';
const proof = 'c'.repeat(32);
const source = 'runtime one';
const pathOf = (text: string) => `/frame-runtime/${createHash('sha256').update(text).digest('hex')}.js`;

afterEach(() => vi.unstubAllGlobals());

function device() {
  const kept = new Map<string, Response>();
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => kept.get(key)?.clone(),
      put: async (key: string, response: Response) =>
        void kept.set(key, new Response(await response.arrayBuffer(), { headers: response.headers })),
    }),
  });
  return kept;
}

/** One game open: the frame asks for its runtime; resolves with the text it got, or null. */
async function openFrame(text: string, event: Record<string, unknown> = {}, asked: object = {}) {
  const contentWindow = { postMessage: vi.fn() };
  const stop = serveFrameRuntime({ contentWindow } as unknown as HTMLIFrameElement, games, proof);
  const message = new MessageEvent('message', {
    data: { type: 'ogm.frame.runtime', path: pathOf(text), proof, ...asked },
    origin: 'null',
  });
  for (const [name, value] of Object.entries({ source: contentWindow, ...event }))
    Object.defineProperty(message, name, { value });
  window.dispatchEvent(message);
  // Its own frame always gets an answer, however busy the machine is. The short wait is for the write that follows it,
  // and for a stranger, who gets none.
  const stranger = 'source' in event || 'origin' in event || 'proof' in asked;
  if (!stranger) await vi.waitFor(() => expect(contentWindow.postMessage).toHaveBeenCalled(), 5_000);
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop();
  const [sent] = contentWindow.postMessage.mock.calls;
  if (!sent) return undefined;
  const { body } = sent[0] as { body: ArrayBuffer | null };
  return body && new TextDecoder().decode(body);
}

it('downloads a runtime once per version and keeps only the newest', async () => {
  const kept = device();
  const fetch = vi.fn(async (url: string) => new Response(url === games + pathOf(source) ? source : 'runtime two'));
  vi.stubGlobal('fetch', fetch);
  expect(await openFrame(source)).toBe(source);
  expect(await openFrame(source)).toBe(source);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]![1 as never]).toMatchObject({ credentials: 'omit', redirect: 'error' });
  expect(await openFrame('runtime two')).toBe('runtime two');
  expect(await openFrame('runtime two')).toBe('runtime two');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(kept.size).toBe(1);
});

it('leaves the frame to load the runtime when the copy is not the one it named', async () => {
  device();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('something else')),
  );
  expect(await openFrame(source)).toBeNull();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('gone', { status: 404 })),
  );
  expect(await openFrame(source)).toBeNull();
});

it('answers only its own frame, for a runtime', async () => {
  device();
  const fetch = vi.fn(async () => new Response(source));
  vi.stubGlobal('fetch', fetch);
  expect(await openFrame(source, { source: {} })).toBeUndefined();
  expect(await openFrame(source, { origin: games })).toBeUndefined();
  expect(await openFrame(source, {}, { proof: 'd'.repeat(32) })).toBeUndefined();
  expect(await openFrame(source, {}, { path: '/h/game/build/index.html' })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
