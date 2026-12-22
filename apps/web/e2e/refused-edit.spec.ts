import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

test('takes back an edit the game refuses, and goes on working, also after a reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the editor and the game talk the same way at every size');
  test.slow();
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await serveOneSkeletonGame(page);
  await openEditor(page);
  const canvas = page.getByLabel('Editor canvas');

  await canvas.click({ force: true, position: { x: 180, y: 120 } });
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  await canvas.click({ force: true, position: { x: 220, y: 160 } });
  await expect(page.locator('.notify-stack')).toHaveText('This cellar holds one skeleton');
  await expect.poll(() => api.transactions.length).toBe(3);
  expect(api.transactions[2]!.label).toBe(`Undo ${api.transactions[1]!.label}`);
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  expect(await bridgeState(page)).toBe('ready');

  /* The refused step is gone from Undo: the next one is the first skeleton. */
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await menu.getByRole('button', { name: 'Back' }).click();
  await menu.getByRole('button', { name: 'Close menu' }).click();
  await expect.poll(() => shown(page)).toBe('Skeletons: 0');
  await canvas.click({ force: true, position: { x: 200, y: 140 } });
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  await expect.poll(() => api.transactions.length).toBe(5);

  await openEditor(page);
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  expect(await bridgeState(page)).toBe('ready');
});

/** Loads the page afresh. */
async function openEditor(page: Page): Promise<void> {
  await page.goto('/g/game?mode=edit&test');
  await page.getByLabel('Game editor').click();
  await page.getByRole('button', { name: 'Skeleton' }).click();
  await page.getByLabel('Editor canvas').waitFor();
}

function shown(page: Page): Promise<string | null | undefined> {
  return Promise.resolve(gameFrame(page)?.evaluate(() => document.body.textContent)).catch(() => undefined);
}

async function serveOneSkeletonGame(page: Page): Promise<void> {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/one-skeleton-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  const files = {
    'index.html': ['text/html', '<body><script type="module" src="./game.js"></script></body>'],
    'game.js': ['text/javascript', outputFiles[0]!.text],
  };
  for (const [name, [type, body]] of Object.entries(files)) {
    await page.route(`**/api/v1/artifacts/bytes/game/**/${name}*`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': type!, 'x-ogm-transformed-integrity': 'identity' },
        body,
      }),
    );
  }
}
