import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const text = (path: string) => `bytes of ${path}`;
const games = 'https://games.example.test';
const proof = 'c'.repeat(32);
const runtime = 'the frame runtime';
const pictures = Array.from({ length: 8 }, (_, index) => `media/part-${index}.webp`);
const names = ['index.html', 'assets/game.js', ...pictures];
const plan = 'assets/cache-plan.json';
const once = Object.fromEntries(['runtime', plan, ...names].map((name) => [name, 1]));

type Reply = { id?: string; status?: number; nonce?: string; body?: ArrayBuffer };
type Call = 'open' | 'match' | 'read' | 'put';
/** What a call waits for. A read also says which file. */
type Wait = Partial<Record<Call, (key: string) => Promise<unknown>>>;

/** The real clock: hashing and streams need it while the page's own timers are faked. */
const rest = globalThis.setTimeout;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const never = () => new Promise<never>(() => undefined);
const atOnce = () => Promise.resolve();
/** The two files every start reads first: the runtime and the file list. */
const small = (key: string) => /\/(?:kept|plan)\//u.test(key);

let kept: Map<string, Response>;
let fetched: string[];
let asked: number;

/** A phone's storage. What it keeps outlives a visit; each call first waits for what `wait` names. */
function phone(wait: Wait = {}) {
  const answer = async (call: Call, key = '') => {
    asked += 1;
    await wait[call]?.(key);
  };
  vi.stubGlobal('caches', {
    async open() {
      await answer('open');
      return {
        async match(key: string) {
          await answer('match');
          const hit = kept.get(key)?.clone();
          const read = async () => {
            await answer('read', key);
            return new Response(hit!.body).arrayBuffer();
          };
          return hit && Object.defineProperty(hit, 'arrayBuffer', { value: read });
        },
        async put(key: string, response: Response) {
          const body = await response.arrayBuffer();
          await answer('put');
          kept.set(key, new Response(body, { headers: response.headers }));
        },
        delete: async (key: string) => kept.delete(key),
      };
    },
  });
}

/** The games host with one build. Small pictures that wait together come in one answer. */
async function serve(request: string): Promise<Response> {
  const url = new URL(request, 'https://app.example.test');
  if (url.pathname.startsWith('/frame-runtime/')) {
    fetched.push('runtime');
    return new Response(runtime);
  }
  const path = url.pathname.slice('/api/v1/artifacts/bytes/game/build/'.length);
  const paths = [path, ...(url.searchParams.get('more')?.split(',') ?? [])];
  fetched.push(...paths);
  const headers = { 'x-ogm-transformed-integrity': 'identity', 'x-ogm-asset-content-type': 'image/webp' };
  if (path === 'assets/cache-plan.json') {
    const entry = (name: string) => ({ url: `../${name}`, sourcePath: name, sha256: sha(text(name)) });
    const entries = names.map((name) => ({ ...entry(name), bytes: text(name).length }));
    return new Response(JSON.stringify({ entries }), { headers });
  }
  if (paths.length === 1) return new Response(text(path), { headers });
  const head = JSON.stringify(paths.map((name) => ({ path: name, size: text(name).length, type: 'image/webp' })));
  return new Response(`${head}\n${paths.map(text).join('')}`, {
    headers: { ...headers, 'x-ogm-asset-content-type': 'application/x-ogm-files' },
  });
}

/** Let time pass until `done`, for a minute at most. Resolves with the milliseconds the page waited. */
async function pass(done: () => boolean): Promise<number> {
  for (let waited = 0; waited < 60_000; waited += 250) {
    for (let turn = 0; turn < 4; turn += 1) await new Promise((resolve) => rest(resolve, 1));
    if (done()) return waited;
    await vi.advanceTimersByTimeAsync(250);
  }
  return Infinity;
}

/** One visit: the page starts afresh, the frame gets its runtime, then the game asks for all its files at once. */
async function visit() {
  vi.useRealTimers();
  vi.resetModules();
  const { serveAssetPort } = await import('./asset-broker.js');
  const { serveFrameRuntime } = await import('./frame-runtime-store.js');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  fetched = [];
  asked = 0;

  const contentWindow = { postMessage: vi.fn() };
  const stopRuntime = serveFrameRuntime({ contentWindow } as unknown as HTMLIFrameElement, games, proof);
  const data = { type: 'ogm.frame.runtime', path: `/frame-runtime/${sha(runtime)}.js`, proof };
  const message = new MessageEvent('message', { data, origin: 'null' });
  Object.defineProperty(message, 'source', { value: contentWindow });
  window.dispatchEvent(message);
  let waited = await pass(() => contentWindow.postMessage.mock.calls.length > 0);

  const replies: Reply[] = [];
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage(reply: Reply) {
      if (!reply.id || !reply.status) return;
      replies.push(reply);
      if (reply.nonce) queueMicrotask(() => receive({ ack: reply.id, nonce: reply.nonce }));
    },
    start: () => undefined,
    close: () => undefined,
  };
  const receive = (received: unknown) => port.onmessage?.({ data: received } as MessageEvent<unknown>);
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  receive({ id: 'plan', path: 'assets/cache-plan.json' });
  waited += await pass(() => replies.length === 1);
  // The first picture is wanted twice at once, as in a real game.
  const wanted = [...names.slice(0, 3), pictures[0]!, ...names.slice(3)];
  for (const [index, path] of wanted.entries()) receive({ id: `${index}`, path, limit: 1024 * 1024 });
  waited += await pass(() => replies.length === wanted.length + 1);
  // Late answers and writes under way end before the next visit.
  await vi.advanceTimersByTimeAsync(5_000);
  await pass(() => true);
  stopRuntime();
  stop();
  const decode = (body?: ArrayBuffer | null) => (body ? new TextDecoder().decode(body) : '');
  return {
    waited,
    runtimes: contentWindow.postMessage.mock.calls.map(([sent]) => decode((sent as { body: ArrayBuffer }).body)),
    files: replies.slice(1).map(({ id, status, body }) => `${wanted[Number(id)]} ${status} ${decode(body)}`),
    downloads: fetched.reduce<Record<string, number>>((all, name) => ({ ...all, [name]: (all[name] ?? 0) + 1 }), {}),
    asked,
  };
}
const everything = [...names, pictures[0]!].map((name) => `${name} 200 ${text(name)}`).sort();

beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('fetch', vi.fn(serve));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each<[string, Wait, number, string[]]>([
  ['opening it', { open: never }, 2_500, []],
  ['looking for a file', { match: never }, 2_500, []],
  ['reading the runtime it has', { read: never }, 2_500, []],
  [
    'reading the file list it has',
    { read: (key) => (key.includes('/plan/') ? never() : atOnce()) },
    3_000,
    ['runtime'],
  ],
  ['reading a file of the game', { read: (key) => (small(key) ? atOnce() : never()) }, 11_000, ['runtime', plan]],
  ['saving a file', { put: never }, 2_500, []],
])('opens a game when the storage never answers %s', async (call, wait, limit, had) => {
  if (call.startsWith('reading')) {
    phone();
    await visit();
  }
  phone(wait);
  const { waited, runtimes, files, downloads } = await visit();
  expect(waited).toBeLessThanOrEqual(limit);
  expect(runtimes).toEqual([runtime]);
  expect([...files].sort()).toEqual(everything);
  // Only the picture the game wants twice at once may come twice: such a phone can't keep it.
  expect({ ...Object.fromEntries(had.map((name) => [name, 1])), ...downloads, [pictures[0]!]: 1 }).toEqual(once);
});

it('asks a silent storage once, ignores its late answer, and finds everything there on the next visit', async () => {
  phone();
  expect((await visit()).downloads).toEqual(once);
  phone({ open: () => sleep(4_000) });
  const silent = await visit();
  expect(silent.asked).toBe(1);
  expect(silent.runtimes).toEqual([runtime]);
  expect([...silent.files].sort()).toEqual(everything);
  phone();
  const next = await visit();
  expect(next.downloads).toEqual({});
  expect([...next.files].sort()).toEqual(everything);
});

it('keeps using a slow storage that still answers, however long its queue is', async () => {
  let queue = Promise.resolve();
  const inTurn = () => (queue = queue.then(() => sleep(700)));
  phone({ open: inTurn, match: inTurn, read: inTurn, put: inTurn });
  expect((await visit()).downloads).toEqual(once);
  const { downloads, files } = await visit();
  expect(downloads).toEqual({});
  expect([...files].sort()).toEqual(everything);
});

it('waits for a big file that an old phone needs seconds to read', async () => {
  phone();
  await visit();
  phone({ read: (key) => (small(key) ? atOnce() : sleep(6_000)) });
  expect((await visit()).downloads).toEqual({});
});
