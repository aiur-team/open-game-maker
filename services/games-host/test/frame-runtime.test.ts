import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { frameBootstrap, frameRoutes, frameRuntimeFile } from '../src/frame-bootstrap.js';

vi.mock('node:zlib', { spy: true });

const appOrigin = 'https://app.example.test';
const games = 'https://games.example.test';
const runtimeSource = 'globalThis.OGMFrameRuntime = { startFrameRuntime() {} };';
const bootstrap = () =>
  new Request(`${games}/frame-bootstrap/game/build/index.html`, {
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
