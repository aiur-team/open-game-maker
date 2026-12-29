import { readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });
test.setTimeout(180_000);

const files: Record<string, { body: Buffer; type: string }> = {
  'index.html': {
    body: Buffer.from('<html><body><script type="module" src="./assets/game.js"></script></body></html>'),
    type: 'text/html',
  },
  'data.bin': { body: Buffer.alloc(100_000, 7), type: 'application/octet-stream' },
};
let server: Server;
let dataRequests = 0;

test.beforeAll(async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/stall-once-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  files['assets/game.js'] = { body: Buffer.from(outputFiles[0]!.contents), type: 'text/javascript' };
  server = createServer((request, response: ServerResponse) => {
    const path = new URL(request.url!, 'http://127.0.0.1').pathname.slice(1);
    const file = files[path];
    if (!file) return response.writeHead(404).end();
    response.writeHead(200, {
      'x-ogm-asset-content-type': file.type,
      'x-ogm-transformed-integrity': 'identity',
      'content-length': file.body.byteLength,
    });
    // The first load's file stops after its first bytes and never ends, as on the stuck iPads.
    if (path === 'data.bin' && ++dataRequests === 1) return void response.write(file.body.subarray(0, 1_000));
    response.end(file.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test('a load that stops is reloaded once by itself, and the frame summary counts it', async ({ page }) => {
  const buildId = 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XB';
  dataRequests = 0;
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  // A real build and branch, so the screen sends frame summaries.
  const doc = JSON.parse(readFileSync(new URL('./fixtures/bridge-game/design/design.json', import.meta.url), 'utf8'));
  await page.route('**/api/v1/games/game/branches/main/design', (route) =>
    route.fulfill({ json: { rev: 4, buildId, branchId: 'b_01K8Z6Y7X8P9Q0R1S2T3V4W5X7', doc } }),
  );
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      headers: { 'x-ogm-user-id': 'u1', 'x-ogm-capability': 'creator', 'x-ogm-platform-role': 'none' },
      json: { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' },
    }),
  );
  const summaries: Record<string, unknown>[] = [];
  await page.route('**/api/v1/games/game/play-events', (route) => {
    const { events } = route.request().postDataJSON() as {
      events: { name: string; props?: Record<string, unknown> }[];
    };
    summaries.push(...events.filter(({ name }) => name === 'frame_stats').map(({ props }) => props!));
    return route.fulfill({ json: { accepted: events.length, rejected: 0, reasons: [] } });
  });
  await page.route('**/api/v1/artifacts/bytes/game/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/').slice(7).join('/');
    return route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path}` });
  });

  await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.game-loading-progress')).toBeVisible();
  // Up to a minute without load progress, then a second frame asks for the file again (the frame swap can briefly
  // hide the bar, so wait for the request, not the bar).
  await expect.poll(() => dataRequests, { timeout: 100_000 }).toBe(2);
  // The second frame loads the game; the player never sees a failure.
  await expect(page.locator('.game-loading-progress')).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(dataRequests).toBe(2);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
  await expect.poll(() => summaries.length).toBeGreaterThan(0);
  expect(summaries.filter(({ loadRestarts }) => loadRestarts !== undefined)).toEqual([
    expect.objectContaining({ loadRestarts: 1, buildId }),
  ]);
});
