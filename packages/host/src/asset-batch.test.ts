import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pickBatch } from './asset-batch.js';
import { serveAssetPort } from './asset-broker.js';
import { frameHashStore } from './asset-cas.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
type Reply = { id?: string; status?: number; nonce?: string; body?: ArrayBuffer };

let kept: Map<string, Response>;
let fetched: string[];
beforeEach(() => {
  kept = new Map();
  fetched = [];
});
afterEach(() => vi.unstubAllGlobals());

const names = Array.from({ length: 12 }, (_, index) => `media/sprite-${index}.webp`);
const text = (path: string) => `bytes of ${path}`;

/**
 * A games API: `batches` off is one deployed before batches; `spoil` changes the parts it sends. The device answers
 * the `late` file's own request "not here" only after the batch has saved it.
 */
function api({
  batches = true,
  storage = true,
  late = '',
  spoil = (parts: { path: string; body: string }[]) => parts,
} = {}) {
  const lateKey = late && `https://cas.ogm.invalid/${sha(text(late))}`;
  let looking = () => undefined as void;
  const looked = new Promise<void>((resolve) => (looking = resolve));
  let batchAsked = false;
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (key: string) => {
        const found = kept.get(key)?.clone();
        if (key === lateKey && batchAsked && !found) {
          looking();
          await vi.waitFor(() => expect(kept.has(key)).toBe(true));
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return found;
      },
      put: async (key: string, response: Response) => {
        if (!storage) throw new DOMException('full', 'QuotaExceededError');
        kept.set(key, new Response(await response.arrayBuffer(), { headers: response.headers }));
      },
      delete: async (key: string) => kept.delete(key),
    }),
  });
  const headers = { 'x-ogm-transformed-integrity': 'identity', 'x-ogm-asset-content-type': 'image/webp' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: string) => {
      const url = new URL(request, 'https://app.example.test');
      const path = url.pathname.slice('/api/v1/artifacts/bytes/game/build/'.length);
      const paths = [path, ...(url.searchParams.get('more')?.split(',') ?? [])];
      fetched.push(paths.join(' '));
      if (path === 'assets/cache-plan.json')
        return new Response(
          JSON.stringify({
            entries: names.map((name) => ({
              url: `../${name}`,
              sourcePath: name,
              sha256: sha(text(name)),
              bytes: text(name).length,
            })),
          }),
          { headers },
        );
      if (!batches || paths.length === 1) return new Response(text(path), { headers });
      if (paths.includes(late)) {
        batchAsked = true;
        await looked;
      }
      const parts = spoil(paths.map((name) => ({ path: name, body: text(name) })));
      const head = JSON.stringify(
        parts.map((part) => ({ path: part.path, size: part.body.length, type: 'image/webp' })),
      );
      return new Response(`${head}\n${parts.map((part) => part.body).join('')}`, {
        headers: { ...headers, 'x-ogm-asset-content-type': 'application/x-ogm-files' },
      });
    }),
  );
}

/** The game asks for its plan, then for all its pictures at once. */
async function open(paths = names): Promise<Record<string, string>> {
  const replies = new Map<string, Reply>();
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage(message: Reply) {
      if (!message.id || !message.status) return;
      replies.set(message.id, message);
      if (message.nonce) queueMicrotask(() => receive({ ack: message.id, nonce: message.nonce }));
    },
    start: () => undefined,
    close: () => undefined,
  };
  const receive = (data: unknown) => port.onmessage?.({ data } as MessageEvent<unknown>);
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  receive({ id: 'plan', path: 'assets/cache-plan.json' });
  await vi.waitFor(() => expect(replies.has('plan')).toBe(true));
  // With the limit the game's loader sends, four requests run at once.
  for (const path of paths) receive({ id: path, path, limit: 1024 * 1024 });
  await vi.waitFor(() => expect(replies.size).toBe(paths.length + 1));
  await new Promise((resolve) => setTimeout(resolve, 10));
  stop();
  return Object.fromEntries(
    paths.map((path) => [path, `${replies.get(path)!.status} ${new TextDecoder().decode(replies.get(path)!.body)}`]),
  );
}
const everyFile = Object.fromEntries(names.map((name) => [name, `200 ${text(name)}`]));
const timesAsked = () =>
  names.map(
    (name) =>
      fetched
        .join(' ')
        .split(' ')
        .filter((path) => path === name).length,
  );

it('asks for the small files that wait together in one request, each once', async () => {
  api();
  expect(await open()).toEqual(everyFile);
  expect(timesAsked()).toEqual(names.map(() => 1));
  expect(fetched.length).toBeLessThan(6);
  fetched = [];
  expect(await open()).toEqual(everyFile);
  expect(fetched).toEqual([]);
});

it('asks once for a file that is saved while its own request still looks for it on the device', async () => {
  api({ late: names[4] });
  expect(await open()).toEqual(everyFile);
  expect(timesAsked()).toEqual(names.map(() => 1));
});

it('gets every file from an API that answers one file per request', async () => {
  api({ batches: false });
  expect(await open()).toEqual(everyFile);
});

it('hands over a batch’s files when the device can keep nothing', async () => {
  api({ storage: false });
  expect(await open()).toEqual(everyFile);
  expect(timesAsked()).toEqual(names.map(() => 1));
});

it('leaves a file that already waits here out of the next batch', async () => {
  api({ storage: false });
  const [first, second, third] = names as [string, string, string];
  const limit = 1024 * 1024;
  const scope = { gameId: 'game', buildId: 'build', maxBytes: limit, waiting: [{ path: second, method: 'GET' }] };
  const read = frameHashStore(scope, (path) => fetch(`/api/v1/artifacts/bytes/game/build/${path}`))!;
  const ask = (path: string) => read({ path, limit }, new Headers(), new AbortController().signal);
  await ask(first);
  await new Promise((resolve) => setTimeout(resolve, 10));
  (await ask(third)).claim?.release();
  expect(fetched).toEqual(['assets/cache-plan.json', `${first} ${second}`]);
  expect(await (await ask(second)).response!.text()).toBe(text(second));
});

it.each([
  ['left out', (parts: { path: string; body: string }[]) => parts.slice(0, 1)],
  ['changed', (parts: { path: string; body: string }[]) => parts.map((p) => ({ ...p, body: p.body.toUpperCase() }))],
  ['misnamed', (parts: { path: string; body: string }[]) => parts.map((p) => ({ ...p, path: `x/${p.path}` }))],
  ['cut short', (parts: { path: string; body: string }[]) => parts.map((p, i) => (i ? { ...p, body: '' } : p))],
])('asks again by itself for a file that was %s', async (_name, spoil) => {
  api({ spoil });
  expect(await open()).toEqual(everyFile);
});

it('keeps a batch to 32 files and 1 MB', () => {
  const file = (index: number, size: number) => ({ path: `a/${index}.webp`, hash: `${index}`, size });
  const many = Array.from({ length: 50 }, (_, index) => file(index + 1, 1_000));
  expect(pickBatch(file(0, 1_000), many)).toHaveLength(32);
  const large = Array.from({ length: 50 }, (_, index) => file(index + 1, 250 * 1024));
  expect(pickBatch(file(0, 250 * 1024), large)).toHaveLength(4);
});
