import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import { brotliDecompressSync } from 'node:zlib';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { frameBootstrap, frameRoutes, frameRuntimeFile } from '../src/frame-bootstrap.js';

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

it('sends the runtime packed', async () => {
  const app = new Hono();
  frameRoutes(app, appOrigin, runtimeSource, games);
  const { path } = frameRuntimeFile(runtimeSource);
  const file = await app.request(`${games}${path}`, { headers: { 'accept-encoding': 'gzip, deflate, br' } });
  expect(file.headers.get('content-encoding')).toBe('br');
  expect(file.headers.get('vary')).toBe('Accept-Encoding');
  expect(brotliDecompressSync(Buffer.from(await file.arrayBuffer())).toString()).toBe(runtimeSource);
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
    { type: 'ogm.frame.runtime', path, proof: 'c'.repeat(32) },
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
