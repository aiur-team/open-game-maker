import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serveAssetPort } from './asset-broker.js';
import { cdnFrameFiles } from './asset-cdn-files.js';
import { createAssetClient } from './asset-client.js';
import { createAssetFetch } from './asset-fetch.js';
import type { ReportBytes } from './asset-opening.js';
import { installAssetXhr } from './asset-xhr.js';
import { serveFrameRuntime } from './frame-runtime-store.js';

const root = 'https://games.example.test/frame-bootstrap/game/build/';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
let cleanup: (() => void)[] = [];

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: 0 }));
afterEach(() => {
  for (const stop of cleanup) stop();
  cleanup = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The two ends of a frame's port: the app holds one, the frame the other. */
function channel() {
  type End = { onmessage: ((event: MessageEvent) => void) | null };
  const app: End = { onmessage: null };
  const frame: End = { onmessage: null };
  const port = (own: End, other: End) =>
    Object.assign(own, {
      postMessage: (data: unknown) => queueMicrotask(() => other.onmessage?.(new MessageEvent('message', { data }))),
      start: () => undefined,
      close: () => undefined,
    }) as unknown as MessagePort;
  return { app: port(app, frame), frame: port(frame, app) };
}

/**
 * A frame whose build arrives piece by piece, as on a slow connection: from the API with the build's plan or without,
 * or from the games Worker, whose list names the runtime too (#3324).
 */
async function slowFrame(
  files: Record<string, { bytes: number; headers?: Record<string, string> }>,
  from: 'api' | 'api without a plan' | 'worker' = 'api',
) {
  const sources: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
  const plan = {
    entries: Object.entries(files).map(([path, { bytes }]) => ({
      url: `../${path}`,
      sourcePath: path,
      sha256: hash(path),
      bytes,
    })),
  };
  const list = Object.fromEntries(
    Object.entries(files).map(([path, { bytes }]) => [path, { key: `${hash(path)}.bin`, bytes }]),
  );
  vi.stubGlobal('caches', {
    open: async () => ({ match: async () => undefined, put: async () => undefined, delete: async () => false }),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('files.json')) return new Response(JSON.stringify({ files: list }));
      const path = Object.keys(files).find((name) => url.includes(hash(name))) ?? url.split('/build/')[1]!;
      if (path === 'assets/cache-plan.json')
        return from === 'api' ? new Response(JSON.stringify(plan)) : new Response(null, { status: 404 });
      const body = new ReadableStream<Uint8Array>({ start: (source) => void (sources[path] = source) });
      const { headers } = files[path.split('?', 1)[0]!]!;
      return new Response(body, { headers: { 'x-ogm-transformed-integrity': 'identity', ...headers } });
    }),
  );
  const openings: number[] = [];
  const { app, frame } = channel();
  const store =
    from === 'worker' ? await cdnFrameFiles('https://play.example.test/g/game/build/', 'list', async () => 't') : null;
  cleanup.push(
    serveAssetPort(app, 'game', 'build', {
      onProgress: (opening) => openings.push(opening),
      ...(store ? { files: store } : {}),
    }),
  );
  const client = createAssetClient(frame);
  const progress = new WeakMap<AbortSignal, ReportBytes>();
  const assetFetch = createAssetFetch(root, 'game', 'build', client, vi.fn(), progress);
  cleanup.push(installAssetXhr(root, assetFetch, {}, progress).dispose, () => client.close());
  return {
    openings,
    /** The frame asks for these itself, before there is a game: the runtime, then the game's page. */
    open: (path: string) => void client.request(path, { method: 'GET' }).catch(() => undefined),
    get(path: string) {
      const events: [loaded: number, total: number][] = [];
      const xhr = new XMLHttpRequest();
      xhr.open('GET', path);
      xhr.responseType = 'arraybuffer';
      xhr.onprogress = (event) => events.push([event.loaded, event.lengthComputable ? event.total : 0]);
      xhr.send();
      return { events, xhr };
    },
    async arrive(path: string, bytes: number) {
      await vi.waitFor(() => expect(sources[path]).toBeDefined());
      vi.setSystemTime(Date.now() + 100);
      sources[path]!.enqueue(new Uint8Array(bytes));
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    finish: (path: string) => sources[path]!.close(),
  };
}

it.each([
  ['with its length', { 'content-length': '4000' }],
  ['without a length', undefined],
  ['compressed, with the length of the compressed bytes', { 'content-encoding': 'gzip', 'content-length': '900' }],
])('a game sees the bytes of a file that arrives %s while it is still on its way', async (_name, headers) => {
  const frame = await slowFrame({ 'data.bin': { bytes: 4_000, ...(headers ? { headers } : {}) } });
  const { events, xhr } = frame.get('data.bin');
  await frame.arrive('data.bin', 1_000);
  await frame.arrive('data.bin', 1_500);
  expect(events).toEqual([
    [1_000, 4_000],
    [2_500, 4_000],
  ]);
  expect(xhr.readyState).toBe(1);
  await frame.arrive('data.bin', 1_500);
  frame.finish('data.bin');
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  // The last report names the whole size too: a bar must not fall back when the file is complete.
  expect(events.at(-1)).toEqual([4_000, 4_000]);
  expect((xhr.response as ArrayBuffer).byteLength).toBe(4_000);
});

it.each([
  ['the length of a plain answer', { 'content-length': '4000' }, 4_000],
  ['no total for a compressed one', { 'content-encoding': 'br', 'content-length': '4000' }, 0],
])('without a file list, a game gets %s', async (_name, headers, total) => {
  const frame = await slowFrame({ 'data.bin': { bytes: 4_000, headers } }, 'api without a plan');
  const { events } = frame.get('data.bin');
  await frame.arrive('data.bin', 1_000);
  expect(events).toEqual([[1_000, total]]);
});

it('counts the page and code of a game for the app, and only shows signs of life for its other files', async () => {
  const frame = await slowFrame({
    'index.html': { bytes: 100 },
    'assets/game.js': { bytes: 800 },
    'assets/game.css': { bytes: 100 },
    'music.ogg': { bytes: 9_000 },
  });
  const page = 'index.html?frameObserver=2';
  frame.open(page);
  await frame.arrive(page, 100);
  frame.finish(page);
  const code = frame.get('assets/game.js');
  await frame.arrive('assets/game.js', 400);
  expect(frame.openings.at(-1)).toBeCloseTo(0.7);
  await frame.arrive('assets/game.js', 400);
  frame.finish('assets/game.js');
  await vi.waitFor(() => expect(code.xhr.readyState).toBe(4));
  const reports = frame.openings.length;
  frame.get('music.ogg');
  await frame.arrive('music.ogg', 5_000);
  expect(frame.openings.length).toBeGreaterThan(reports);
  expect(frame.openings.at(-1)).toBeCloseTo(0.94);
});

it('counts the runtime with the page and code where all of them come from the games Worker', async () => {
  const runtime = '__ogm_frame_runtime.js';
  const page = 'index.html?frameObserver=2';
  const frame = await slowFrame(
    {
      [runtime]: { bytes: 1_000 },
      '__ogm_frame_observer_v2.js': { bytes: 5_000 },
      'index.html': { bytes: 100 },
      [page]: { bytes: 100 },
      'assets/game.js': { bytes: 900 },
      'data.bin': { bytes: 9_000, headers: { 'content-encoding': 'br', 'content-length': '300' } },
    },
    'worker',
  );
  const steps: [path: string, bytes: number][] = [
    [runtime, 500],
    [runtime, 500],
    [page, 100],
    ['assets/game.js', 450],
    ['assets/game.js', 450],
  ];
  const seen: string[] = [];
  for (const [path, bytes] of steps) {
    if (path !== steps[seen.length - 1]?.[0]) frame.open(path);
    await frame.arrive(path, bytes);
    seen.push(frame.openings.at(-1)!.toFixed(2));
  }
  expect(seen).toEqual(['0.20', '0.40', '0.46', '0.73', '1.00']);
  const { events } = frame.get('data.bin');
  await frame.arrive('data.bin', 1_000);
  expect(events).toEqual([[1_000, 9_000]]);
});

it('counts the runtime against the size its page names, also when the answer is compressed', async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (controller) => void (source = controller) });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { headers: { 'content-encoding': 'br', 'content-length': '200' } })),
  );
  const openings: number[] = [];
  const contentWindow = { postMessage: vi.fn() } as unknown as Window;
  const proof = 'c'.repeat(32);
  cleanup.push(
    serveFrameRuntime({ contentWindow } as HTMLIFrameElement, 'https://games.example.test', proof, (opening) =>
      openings.push(opening),
    ),
  );
  const data = { type: 'ogm.frame.runtime', path: `/frame-runtime/${hash('runtime')}.js`, proof, bytes: 1_000 };
  window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source: contentWindow }));
  for (const bytes of [250, 500, 250]) source.enqueue(new Uint8Array(bytes));
  await vi.waitFor(() => expect(openings.map((opening) => opening.toFixed(2))).toEqual(['0.10', '0.30', '0.40']));
});
