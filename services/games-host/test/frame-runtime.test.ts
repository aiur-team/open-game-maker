import { Hono } from 'hono';
import { expect, it } from 'vitest';
import { frameBootstrap, frameRoutes, frameRuntimeFile } from '../src/frame-bootstrap.js';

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
  // The app hears that the page is there before the browser starts on the runtime (#3357).
  expect(html.indexOf("{type:'ogm.frame.page'}")).toBeGreaterThan(0);
  expect(html.indexOf("{type:'ogm.frame.page'}")).toBeLessThan(html.indexOf('ogm-frame-runtime'));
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
