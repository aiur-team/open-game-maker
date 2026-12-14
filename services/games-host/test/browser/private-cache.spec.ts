import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { expect, test } from '@playwright/test';
import { createApp } from '../../src/server.js';
import { markComplete } from '../../src/layout.js';

test('a session-granted content address is reused on a warm reload', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-private-cache-'));
  const directory = join(root, 'game', 'build');
  const body = Buffer.from('private game asset');
  const digest = createHash('sha256').update(body).digest('hex');
  const filename = `${digest}.glb`;
  const grant = 'a'.repeat(43);
  await mkdir(join(directory, 'assets'), { recursive: true });
  await mkdir(join(directory, 'a'));
  await writeFile(join(directory, 'a', filename), body);
  await writeFile(join(directory, 'index.html'), '<body><script src="./boot.js"></script></body>');
  await writeFile(
    join(directory, 'boot.js'),
    `fetch('./a/${filename}').then(r => r.text()).then(t => document.body.dataset.asset = t)`,
  );
  const phase = () => ({ boot: { bytes: 0, files: 0 }, ready: { bytes: 0, files: 0 }, stream: { bytes: 0, files: 0 } });
  await writeFile(
    join(directory, 'assets/cache-plan.json'),
    JSON.stringify({
      version: 1,
      gameId: 'game',
      buildId: 'build',
      built: '2026-11-01T00:00:00.000Z',
      sdkVersion: '1',
      tiers: ['desktop'],
      entries: [
        { sha256: digest, url: `../a/${filename}`, bytes: body.length, kind: 'model', phase: 'boot', tiers: ['*'] },
      ],
      totals: { desktop: phase(), mobile: phase(), low: phase() },
    }),
  );
  await markComplete(directory);
  const app = createApp({
    root,
    appOrigin: 'http://127.0.0.1',
    version: 'test',
    workerScript: join(root, 'worker.js'),
    authorize: async () => ({ allowed: true, cacheable: true }),
  });
  let assetRequests = 0;
  const server = serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      if (new URL(request.url).pathname.endsWith(filename)) assetRequests++;
      return app.fetch(request);
    },
  });
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing test port');
    await page.goto(`http://127.0.0.1:${address.port}/d/game/build/${grant}/`);
    await expect(page.locator('body')).toHaveAttribute('data-asset', 'private game asset');
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-asset', 'private game asset');
    expect(assetRequests).toBe(1);
  } finally {
    server.close();
    await once(server, 'close');
    await rm(root, { recursive: true, force: true });
  }
});
