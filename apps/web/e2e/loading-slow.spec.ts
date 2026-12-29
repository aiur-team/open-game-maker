import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

import { judgeLoadBar, recordLoadBar, type LoadBarSample } from '../../../packages/gm-cli/src/qa-load-bar';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });
test.setTimeout(120_000);

/** Each file, and how long the slow connection takes to deliver it, piece by piece. */
const files: Record<string, { body: Buffer; ms: number; type: string }> = {
  'index.html': {
    body: Buffer.from('<html><body><script type="module" src="./assets/game.js"></script></body></html>'),
    ms: 0,
    type: 'text/html',
  },
  'data.bin': { body: Buffer.alloc(1_000_000, 7), ms: 4_000, type: 'application/octet-stream' },
};
let server: Server;
let sendLength = true;

test.beforeAll(async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/slow-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  files['assets/game.js'] = { body: Buffer.from(outputFiles[0]!.contents), ms: 2_000, type: 'text/javascript' };
  const entries = Object.entries(files).map(([path, { body }]) => ({
    url: `../${path}`,
    sourcePath: path,
    sha256: createHash('sha256').update(body).digest('hex'),
    bytes: body.byteLength,
  }));
  files['assets/cache-plan.json'] = {
    body: Buffer.from(JSON.stringify({ entries })),
    ms: 0,
    type: 'application/json',
  };
  server = createServer(async (request, response) => {
    const file = files[new URL(request.url!, 'http://127.0.0.1').pathname.slice(1)];
    if (!file) return response.writeHead(404).end();
    response.writeHead(200, {
      'x-ogm-asset-content-type': file.type,
      'x-ogm-transformed-integrity': 'identity',
      ...(sendLength ? { 'content-length': file.body.byteLength } : {}),
    });
    const pieces = Math.max(1, file.ms / 50);
    const size = Math.ceil(file.body.byteLength / pieces);
    for (let at = 0; at < file.body.byteLength; at += size) {
      response.write(file.body.subarray(at, at + size));
      if (file.ms) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
test.afterAll(() => void server.close());

// Kevin on House of Loki: "loading bar just goes 0->100% all at once in the last second" (#3357).
test('the loading bar moves with the bytes of a slow game', async ({ page }, testInfo) => {
  sendLength = testInfo.project.name === 'desktop';
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/game/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/').slice(7).join('/');
    return route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}` });
  });
  await page.addInitScript(recordLoadBar);
  await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
  const read = () => page.evaluate(() => (window as unknown as { __ogmLoadBar: LoadBarSample[] }).__ogmLoadBar);
  await expect.poll(async () => judgeLoadBar(await read()).durationMs, { timeout: 60_000 }).not.toBeNull();
  const samples = await read();
  await testInfo.attach('load-bar.json', { body: JSON.stringify(samples), contentType: 'application/json' });
  const result = judgeLoadBar(samples);
  expect(result, JSON.stringify(result)).toMatchObject({ verdict: 'pass' });
  // The app counts the game's code before the game can say anything, then the game counts its big file. Both take many
  // more steps than this, but a busy machine draws several of them at once.
  expect(result.values.filter((value) => value > 5 && value < 25).length).toBeGreaterThan(3);
  expect(result.values.filter((value) => value > 25 && value < 100).length).toBeGreaterThan(10);
  expect(result.values).toEqual([...result.values].sort((a, b) => a - b));
});
