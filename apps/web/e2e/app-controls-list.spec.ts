import { readFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

/* #5005: with a controller in use, the Controls list also names the app's own buttons; without one it doesn't. */
test.use({ serviceWorkers: 'block' });

const DOWN = 13;
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let held: number | undefined;
    const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 1 };
    const buttons = () =>
      Array.from({ length: 17 }, (_, index) => ({
        pressed: index === held,
        touched: index === held,
        value: Number(index === held),
      }));
    Object.assign(window, { holdPad: (index?: number) => (held = index) });
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => (window === window.top ? [{ ...pad, buttons: buttons() }] : []),
    });
  });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installFrameAssetApi(page);
  /* The bridge fixture as controller-layout.spec.ts serves it. */
  const body = await readFile(new URL('./fixtures/bridge-game/index.html', import.meta.url), 'utf8');
  await page.route('**/api/v1/artifacts/bytes/game/*/index.html*', (route) =>
    route.fulfill({
      headers: {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': 'text/html',
        'x-ogm-transformed-integrity': 'identity',
        'cache-control': 'no-store',
      },
      body: body.replaceAll('new URL(document.referrer).origin', JSON.stringify(new URL(route.request().url()).origin)),
    }),
  );
});

async function openControls(page: Page) {
  await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  const paused = page.getByRole('dialog', { name: 'Paused' });
  if (!(await paused.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await paused.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Controls', exact: true }).click();
  return page.getByRole('dialog', { name: 'Controls' });
}

test('lists the app controller buttons only while a controller is in use', async ({ page }) => {
  const dialog = await openControls(page);
  const list = dialog.getByRole('list', { name: 'Open Game Maker controls' });
  await expect(dialog.getByRole('list', { name: 'Game controls' })).toBeVisible();
  await expect(list).toHaveCount(0);
  for (const held of [DOWN, undefined]) {
    await page.evaluate((index) => (window as unknown as { holdPad(i?: number): void }).holdPad(index), held);
    await page.waitForTimeout(300);
  }
  await expect(list).toBeVisible();
  for (const [row, glyph] of [
    ['Next area / previous area', 'L1 R1'],
    ['Move', 'Left stick or D-pad'],
    ['Choose', 'Bottom button'],
    ['Back', 'Right button'],
  ])
    await expect(list.getByRole('listitem').filter({ hasText: row }).getByLabel(glyph)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('controls-gamepad.png') });
});
