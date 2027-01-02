import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { openShell } from './support/editor-shell';
import { bridgeState, gameFrame } from './support/visibility';

test.use({ serviceWorkers: 'block' });

test('takes back an edit the game refuses, and goes on working, also after a reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the editor and the game talk the same way at every size');
  test.slow();
  const api = await openCellar(page);
  const skeletons = page.getByRole('slider', { name: 'Skeletons' });

  await skeletons.fill('1');
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  await expect.poll(() => api.transactions.length).toBe(1);
  await skeletons.fill('2');
  await expect(page.locator('.notify-stack')).toHaveText('This cellar holds one skeleton');
  await expect.poll(() => api.transactions.length).toBe(3);
  expect(api.transactions[2]!.label).toBe(`Undo ${api.transactions[1]!.label}`);
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  await expect(skeletons).toHaveValue('1');
  expect(await bridgeState(page)).toBe('ready');

  /* The refused step is gone from Undo: the next one is the first skeleton. */
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => shown(page)).toBe('Skeletons: 0');
  await skeletons.fill('1');
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  await expect.poll(() => api.transactions.length).toBe(5);

  await page.reload();
  await expect.poll(() => shown(page)).toBe('Skeletons: 1');
  expect(await bridgeState(page)).toBe('ready');
});

/** The settings of a game that holds one skeleton. */
async function openCellar(page: Page) {
  const control = {
    ...{ id: 'cellar.skeletons', label: 'Skeletons', scope: 'global', path: '/globals/cellar.skeletons', default: 0 },
    widget: { kind: 'slider', min: 0, max: 3, step: 1 },
  };
  const chip = { id: 'things', label: 'Things', kind: 'controls', controls: [control.id] };
  const api = await openShell(page, 'Goblin Cellar', {
    manifest: {
      controls: [control],
      editorCategories: [{ id: 'cellar', label: 'Cellar', icon: 'map-folded', subcategories: [chip] }],
    },
    routes: serveOneSkeletonGame,
  });
  await expect(page.getByRole('slider', { name: 'Skeletons' })).toBeEnabled();
  return api;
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
