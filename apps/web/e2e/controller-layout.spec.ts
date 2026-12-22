import { readFile } from 'node:fs/promises';

import { expect, test, type Browser, type Locator, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

/* Core #3402: a player designs the controller in the real designer, then plays with it. The bridge fixture declares a
   stick and two buttons and records every input frame the host sends, so the test sees the game receive each press.
   Another game, Racer, is listed by the games API with a stick and two buttons of its own. */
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
/* A spot the game's own controls don't use: the middle of the screen, a third of the way down. */
const target = { x: 0.5, y: 0.34 };
const racer = {
  actions: { steer: 'stick', fire: 'button', boost: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'steer',
      buttons: [
        { action: 'fire', icon: 'attack', label: 'Fire', behavior: 'tap' },
        { action: 'boost', icon: 'run', label: 'Boost', behavior: 'hold' },
      ],
    },
  },
};
const games = [
  { id: 'game', ownerId: 'u1', title: 'Goblin Cellar', repo: null, createdAt: '2026-12-01T00:00:00Z', canPlay: true },
  { id: 'racer', ownerId: 'u1', title: 'Racer', repo: null, createdAt: '2026-12-01T00:00:00Z', canPlay: true },
];
const viewports = [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

test.use({ serviceWorkers: 'block' });

async function installControllerGame(page: Page): Promise<void> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installFrameAssetApi(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games } }));
  await page.route('**/api/v1/games/racer/controls', (route) => route.fulfill({ json: { inputs: racer } }));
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
  await expect(dialog.locator('.ogm-design-canvas')).toBeVisible();
  return dialog;
}

/** Drags a control on the designer's canvas so its centre lands at a fraction of the screen. */
async function dragOnCanvas(page: Page, dialog: Locator, name: string, to: Centre): Promise<void> {
  const canvas = dialog.locator('.ogm-design-canvas');
  await canvas.scrollIntoViewIfNeeded();
  const from = (await canvas.getByRole('img', { name, exact: true }).boundingBox())!;
  const area = (await canvas.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * to.x, area.y + area.height * to.y, { steps: 8 });
  await page.mouse.up();
}

/** Opens a control's settings from the placed-controls list and gives it an action. */
async function setAction(dialog: Locator, row: string, action: string): Promise<void> {
  const item = dialog.getByRole('group', { name: 'Placed controls' }).getByRole('button', { name: row });
  /* A control fresh from the + is already open; pressing its row again would close it. */
  if ((await item.getAttribute('aria-pressed')) !== 'true') await item.click();
  await dialog.getByRole('group', { name: 'Control settings' }).getByLabel('Does').selectOption({ label: action });
}

async function backToGame(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Controls' });
  // A tap, like a player: a key press would hide the touch controls for a moment. Close resumes the game.
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Holds a finger on Block where the game shows it and returns whether the game received the press. */
async function pressBlock(page: Page): Promise<boolean> {
  const box = (await page.locator('.game-frame [data-action="block"]').first().boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  const frame = gameFrame(page)!;
  /* Only frames sent after this press count, so an earlier press in the same game can't pass for this one. */
  const seen = await frame.evaluate(() => (window as unknown as { __fixture: Fixture }).__fixture.messages.length);
  const pressed = await expect
    .poll(() =>
      frame.evaluate(
        (from) =>
          (window as unknown as { __fixture: Fixture }).__fixture.messages
            .slice(from)
            .some((message) => message.t === 'input.frame' && message.payload?.actions?.block === true),
        seen,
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
  test(`a designed controller plays as placed, stays on this device, and copies or resets, in ${viewport.name}`, async ({
    page,
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'on-screen controls show on a touch screen');
    test.slow();
    await page.setViewportSize(viewport);
    await installControllerGame(page);
    await openGame(page);
    const before = await blockAt(page);

    // 1. The designer opens on this game's own controls, each listed with its action.
    let dialog = await openControls(page);
    await expect(dialog.getByLabel('Edit', { exact: true })).toHaveValue('game');
    /* Nothing is saved yet, so there is nothing to bring this game's own controls back from. */
    await expect(dialog.getByRole('option', { name: 'Copy Goblin Cellar' })).toHaveCount(0);
    const list = dialog.getByRole('group', { name: 'Placed controls' });
    await expect(list.getByRole('button')).toHaveText(['Joystick 1Move', 'Button 1Block', 'Button 2Potion']);

    // 2. Drag Block to a spot the game's own controls don't use; the design saves when the finger lifts.
    await dragOnCanvas(page, dialog, 'Button, Block', target);
    await page.screenshot({ path: testInfo.outputPath(`designer-drag-${viewport.name}.png`) });
    await backToGame(page);

    // 3. Block is where it was dropped, and pressing it there reaches the game.
    await expectAt(page, target);
    await page.screenshot({ path: testInfo.outputPath(`play-moved-${viewport.name}.png`) });
    expect(await pressBlock(page)).toBe(true);

    // 4. After a reload this player keeps the design; another device (empty storage) still has the game's default.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await expectAt(page, target);
    const other = await otherDevice(browser, page, testInfo);
    await openGame(other);
    await expectAt(other, before);
    await other.context().close();

    // 5. Custom starts empty; a single control from the + lands mid-screen, and as Block it plays there.
    dialog = await openControls(page);
    await dialog.getByLabel('Edit', { exact: true }).selectOption('custom');
    await expect(dialog.getByRole('group', { name: 'Placed controls' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Add a control', exact: true }).click();
    await dialog
      .getByRole('group', { name: 'Add a control' })
      .getByRole('button', { name: /^Single/ })
      .click();
    await setAction(dialog, 'Button 1', 'Block');
    await backToGame(page);
    await expectAt(page, { x: 0.5, y: 0.5 });
    await expect(page.locator('.game-frame [data-stick="move"]')).toHaveCount(0);
    expect(await pressBlock(page)).toBe(true);

    // 6. Racer's controls copy without their actions; once its first button does Block, Block plays in Racer's place.
    dialog = await openControls(page);
    await dialog.getByLabel('Edit', { exact: true }).selectOption({ label: 'Copy Racer' });
    /* The layout is now this game's, so Edit names it after this game (Kevin 2026-12-21). */
    await expect(dialog.getByLabel('Edit', { exact: true })).toHaveValue('game');
    await expect(dialog.getByRole('group', { name: 'Placed controls' }).getByRole('button')).toHaveText([
      'Joystick 1',
      'Button 1',
      'Button 2',
    ]);
    /* Both boxes in one read: the sheet may still be sliding in, and moves the canvas between two reads (#3720). */
    const racerFire = await dialog.locator('.ogm-design-canvas').evaluate((element) => {
      const canvas = element.getBoundingClientRect();
      const copied = element.querySelectorAll('[data-design-id]')[1]!.getBoundingClientRect();
      return {
        x: (copied.x + copied.width / 2 - canvas.x) / canvas.width,
        y: (copied.y + copied.height / 2 - canvas.y) / canvas.height,
      };
    });
    await setAction(dialog, 'Button 1', 'Block');
    await page.screenshot({ path: testInfo.outputPath(`designer-copy-${viewport.name}.png`) });
    await backToGame(page);
    await expectAt(page, racerFire);
    expect(await pressBlock(page)).toBe(true);

    // 7. Copying this game brings its own controls back in play.
    dialog = await openControls(page);
    await dialog.getByLabel('Edit', { exact: true }).selectOption({ label: 'Copy Goblin Cellar' });
    await expect(dialog.getByRole('option', { name: 'Copy Goblin Cellar' })).toHaveCount(0);
    await backToGame(page);
    await expectAt(page, before);
  });
}
