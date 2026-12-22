import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { frameBootstrap, frameRoutes, frameRuntimeFile } from '../src/frame-bootstrap.js';

vi.mock('node:zlib', { spy: true });

const appOrigin = 'https://app.example.test';
const games = 'https://games.example.test';
const runtimeSource = 'globalThis.OGMFrameRuntime = { startFrameRuntime() {} };';
const bootstrap = (query = '') =>
  new Request(`${games}/frame-bootstrap/game/build/index.html${query}`, {
    method: 'POST',
    headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
    body: `proof=${'c'.repeat(32)}`,
  });

it('names the runtime by hash so a repeat load reuses it instead of downloading it inline again', async () => {
  const app = new Hono();
  frameRoutes(app, appOrigin, runtimeSource, `${games}/`);
  const response = await app.request(bootstrap());
  const { path, integrity } = frameRuntimeFile(runtimeSource);
  const html = await response.text();
  expect(html).toContain(
    `<script id="ogm-frame-runtime" src="${games}${path}" integrity="${integrity}" crossorigin="anonymous"></script>`,
  );
  // The app hears that the page is there before the browser starts on the runtime (#3767).
  expect(html).toMatch(/\{type:'ogm\.frame\.page'\}.*id="ogm-frame-runtime"/u);
  expect(html).not.toContain(Buffer.from(runtimeSource).toString('base64'));
  expect(html).toContain("document.getElementById('ogm-frame-runtime').remove();");
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('content-security-policy')).toContain(
    `script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' ${games}${path};`,
  );

  const file = await app.request(`${games}${path}`);
  expect(file.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(file.headers.get('access-control-allow-origin')).toBe('*');
  expect(file.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  expect(await file.text()).toBe(runtimeSource);
  const again = await app.request(`${games}${path}`, { headers: { 'if-none-match': file.headers.get('etag')! } });
  expect(again.status).toBe(304);
  expect(await again.text()).toBe('');
  expect((await app.request(`${games}/frame-runtime/${'0'.repeat(64)}.js`)).status).toBe(404);
});

it('keeps the runtime inline when no games origin is configured', async () => {
  const html = await (await frameBootstrap(bootstrap(), appOrigin, 'game', 'build', runtimeSource)).text();
  expect(html).toContain(Buffer.from(runtimeSource).toString('base64'));
  expect(html).not.toContain('ogm-frame-runtime');
  const app = new Hono();
  frameRoutes(app, appOrigin);
  expect((await app.request(`${games}${frameRuntimeFile('').path}`)).status).toBe(404);
});

/** Runs the bootstrap an app with a kept runtime gets, and answers its request with `body`. */
async function openWithApp(body: string | null, change: Record<string, unknown> = {}) {
  const app = new Hono();
  const source = 'globalThis.OGMFrameRuntime = { startFrameRuntime(options) { globalThis.started = options; } };';
  frameRoutes(app, appOrigin, source, games);
  const html = await (await app.request(bootstrap('?appRuntime=1'))).text();
  expect(html).not.toContain('<script id="ogm-frame-runtime"');
  const listeners = new Set<(event: unknown) => void>();
  const parent = { postMessage: vi.fn() };
  const loaded: { src?: string; integrity?: string }[] = [];
  const context = createContext({
    document: {
      currentScript: { remove: vi.fn() },
      createElement: () => ({ remove: vi.fn() }),
      head: {
        append(script: { src?: string; integrity?: string; textContent?: string; onload?: () => void }) {
          if (script.src) loaded.push(script);
          runInContext(script.src ? source : script.textContent!, context);
          script.onload?.();
        },
      },
    },
    window: {
      parent,
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        void (type === 'message' && listeners.add(listener)),
      removeEventListener: (_type: string, listener: (event: unknown) => void) => void listeners.delete(listener),
    },
    location: { href: `${games}/frame-bootstrap/game/build/index.html` },
    crypto: {
      subtle: {
        digest: async (_name: string, data: ArrayBuffer) => createHash('sha256').update(new Uint8Array(data)).digest(),
      },
    },
    ...{ btoa, TextDecoder, Uint8Array, URL, queueMicrotask, setTimeout: vi.fn() },
  });
  runInContext(/<script>([\s\S]*)<\/script>$/u.exec(html)![1]!, context);
  const { path, integrity } = frameRuntimeFile(source);
  expect(parent.postMessage).toHaveBeenCalledWith(
    // The app counts the arriving bytes against this size: an answer's own length is the compressed one.
    { type: 'ogm.frame.runtime', path, proof: 'c'.repeat(32), bytes: Buffer.byteLength(source) },
    appOrigin,
  );
  const send = (event: Record<string, unknown>) => {
    for (const listener of [...listeners]) listener({ isTrusted: true, source: parent, origin: appOrigin, ...event });
  };
  const port = { postMessage: vi.fn(), close: vi.fn() };
  send({ data: { type: 'ogm.asset.init' }, ports: [port] });
  const bytes = body === null ? null : new TextEncoder().encode(body === '' ? source : body).buffer;
  send({ data: { type: 'ogm.frame.runtime', body: bytes }, ports: [], ...change });
  return { context, loaded, integrity, port };
}

it('runs the copy the app hands over without a request of its own', async () => {
  const { context, loaded, port } = await openWithApp('');
  await vi.waitFor(() => expect(context.started).toMatchObject({ port, gameId: 'game', buildId: 'build' }));
  expect(loaded).toEqual([]);
  expect(context.OGMFrameRuntime).toBeUndefined();
});

it.each([
  ['changed', 'globalThis.OGMFrameRuntime = { startFrameRuntime() { globalThis.bad = true; } };'],
  ['missing', null],
])('loads the runtime itself, checked by the browser, when the app’s copy is %s', async (_name, body) => {
  const { context, loaded, integrity } = await openWithApp(body);
  await vi.waitFor(() => expect(context.started).toBeDefined());
  expect(loaded).toMatchObject([{ integrity }]);
  expect(context.bad).toBeUndefined();
});

it('ignores a runtime from any other window or origin', async () => {
  for (const change of [{ source: {} }, { origin: 'https://other.example.test' }, { isTrusted: false }]) {
    const { context, loaded } = await openWithApp('', change);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(context.started).toBeUndefined();
    expect(loaded).toEqual([]);
  }
});

it('sends each client the copy it accepts, compressed once for all of them', async () => {
  const source = `${runtimeSource}\n${'// ä line that repeats\n'.repeat(1000)}`;
  vi.mocked(brotliCompressSync).mockClear();
  vi.mocked(gzipSync).mockClear();
  const app = new Hono();
  frameRoutes(app, appOrigin, source, games);
  const compressed = () => [vi.mocked(brotliCompressSync).mock.calls.length, vi.mocked(gzipSync).mock.calls.length];
  expect(compressed(), 'at the start').toEqual([1, 1]);

  const { path, integrity } = frameRuntimeFile(source);
  const etags = new Set<string>();
  for (const [accepts, encoding, unpack] of [
    ['gzip, deflate, br, zstd', 'br', brotliDecompressSync],
    ['gzip, deflate', 'gzip', gunzipSync],
    ['br;q=0, *;q=0.5', 'gzip', gunzipSync],
    ['identity', null, Buffer.from],
    [undefined, null, Buffer.from],
  ] as const) {
    const ask = (headers = {}, method = 'GET') =>
      app.request(`${games}${path}`, {
        method,
        headers: { ...(accepts && { 'accept-encoding': accepts }), ...headers },
      });
    const full = await ask();
    const body = Buffer.from(await full.arrayBuffer());
    expect(full.headers.get('content-encoding')).toBe(encoding);
    expect(full.headers.get('content-length')).toBe(String(body.byteLength));
    expect(full.headers.get('vary')).toBe('Accept-Encoding');
    // The browser checks the unpacked bytes against the hash in the page.
    expect(`sha256-${createHash('sha256').update(unpack(body)).digest('base64')}`).toBe(integrity);

    const head = await ask({}, 'HEAD');
    expect([head.status, await head.text()]).toEqual([200, '']);
    expect([...head.headers]).toEqual([...full.headers]);

    // No range: a part of a compressed copy can't be unpacked.
    const ranged = await ask({ range: 'bytes=0-99' });
    expect([ranged.status, ranged.headers.get('accept-ranges')]).toEqual([200, null]);
    expect(Buffer.from(await ranged.arrayBuffer())).toEqual(body);

    const etag = full.headers.get('etag')!;
    etags.add(etag);
    const again = await ask({ 'if-none-match': etag });
    expect([again.status, await again.text()]).toEqual([304, '']);
    expect([again.headers.get('etag'), again.headers.get('vary')]).toEqual([etag, 'Accept-Encoding']);
    expect([again.headers.get('content-encoding'), again.headers.get('content-length')]).toEqual([null, null]);
  }
  expect(etags.size, 'each copy has its own name').toBe(3);
  expect(compressed(), 'after every request').toEqual([1, 1]);
});
