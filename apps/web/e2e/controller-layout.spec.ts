import { readFile } from 'node:fs/promises';

import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

/* Core #3402: a player lays out the controller in the real editor, then plays with it. The bridge fixture declares a
   stick and two buttons and records every input frame the host sends, so the test sees the game receive each press. */
type Fixture = { messages: Array<{ t: string; payload?: { actions?: Record<string, unknown> } }> };
type Centre = { x: number; y: number };

const inputs = {
  actions: { move: 'stick', block: 'button', potion: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [
        { action: 'block', icon: 'block', label: 'Block', behavior: 'hold' },
        { action: 'potion', icon: 'heart', label: 'Potion', behavior: 'tap' },
      ],
    },
  },
};
/* A spot none of the presets use: the middle of the screen, a third of the way down. */
const target = { x: 0.5, y: 0.34 };
const viewports = [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

test.use({ serviceWorkers: 'block' });

async function installControllerGame(page: Page): Promise<void> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installFrameAssetApi(page);
  const [template, manifest] = await Promise.all([
    readFile(new URL('./fixtures/bridge-game/index.html', import.meta.url), 'utf8'),
    readFile(new URL('./fixtures/bridge-game/manifest.json', import.meta.url), 'utf8'),
  ]);
  const body = template.replace(
    "await (await fetch('./manifest.json')).json()",
    JSON.stringify({ ...(JSON.parse(manifest) as object), inputs }),
  );
  // Registered after installFrameAssetApi, so this page wins for the game's entry.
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
}

async function openGame(page: Page): Promise<void> {
  await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
}

/** The in-game Block button's centre as a fraction of the screen. */
async function blockAt(page: Page): Promise<Centre> {
  const block = page.locator('.game-frame [data-action="block"]').first();
  await expect(block).toBeVisible({ timeout: 30_000 });
  const box = (await block.boundingBox())!;
  const view = page.viewportSize()!;
  return { x: (box.x + box.width / 2) / view.width, y: (box.y + box.height / 2) / view.height };
}

async function expectAt(page: Page, at: Centre): Promise<void> {
  await expect
    .poll(() => blockAt(page), { timeout: 15_000 })
    .toEqual({
      x: expect.closeTo(at.x, 1.5) as unknown as number,
      y: expect.closeTo(at.y, 1.5) as unknown as number,
    });
}

async function openControls(page: Page) {
  const paused = page.getByRole('dialog', { name: 'Paused' });
  // A reloaded game can come back already paused, with the menu open.
  if (!(await paused.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await paused.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Controls', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Controls' });
  await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
  return dialog;
}

async function backToGame(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Controls' });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  // Taps, like a player: a key press would hide the touch controls for a moment. Back to Paused, then Resume.
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Holds a finger on Block where the game shows it and returns whether the game received the press. */
async function pressBlock(page: Page): Promise<boolean> {
  const box = (await page.locator('.game-frame [data-action="block"]').first().boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const frame = gameFrame(page)!;
  const pressed = await expect
    .poll(() =>
      frame.evaluate(() =>
        (window as unknown as { __fixture: Fixture }).__fixture.messages.some(
          (message) => message.t === 'input.frame' && message.payload?.actions?.block === true,
        ),
      ),
    )
    .toBe(true)
    .then(() => true)
    .catch(() => false);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  return pressed;
}

async function otherDevice(browser: Browser, page: Page, info: TestInfo): Promise<Page> {
  const context = await browser.newContext({ ...info.project.use, viewport: page.viewportSize() });
  const other = await context.newPage();
  await installControllerGame(other);
  return other;
}

for (const viewport of viewports) {
  test(`a dragged control plays where it was dropped and stays on this device, in ${viewport.name}`, async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'on-screen controls show on a touch screen');
    test.slow();
    await page.setViewportSize(viewport);
    await installControllerGame(page);
    await openGame(page);
    const before = await blockAt(page);

    // 1. Drag Block to a spot no preset uses.
    const dialog = await openControls(page);
    const stage = dialog.locator('.ogm-controller-frame');
    const handle = stage.locator('[data-action="block"]').first();
    await stage.scrollIntoViewIfNeeded();
    await expect(handle).toBeVisible();
    const from = (await handle.boundingBox())!;
    const area = (await stage.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * target.x, area.y + area.height * target.y, { steps: 8 });
    await page.mouse.up();
    await page.screenshot({ path: testInfo.outputPath(`editor-drag-${viewport.name}.png`) });

    // 2. Close the editor and go back to the game; the layout is saved as it changes.
    await backToGame(page);

    // 3. Block is where it was dropped, and pressing it there reaches the game.
    await expectAt(page, target);
    await page.screenshot({ path: testInfo.outputPath(`play-moved-${viewport.name}.png`) });
    expect(await pressBlock(page)).toBe(true);

    // 4. After a reload this player keeps the layout; another device (empty storage) still has the game's default.
    //    The layout is stored per game in this browser, like every player setting today, not per account.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await expectAt(page, target);
    const other = await otherDevice(browser, page, testInfo);
    await openGame(other);
    await expectAt(other, before);
    await other.context().close();

    // 5. Reset brings the game's own positions back in play.
    await openControls(page);
    await page.getByRole('dialog', { name: 'Controls' }).getByRole('button', { name: 'Reset', exact: true }).click();
    await backToGame(page);
    await expectAt(page, before);
  });
}
