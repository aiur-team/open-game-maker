import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi, type GameApiFixture } from './support/mock-game-api';

type GameHook = {
  bridgeState: string;
  headRev: number;
  saved: string;
  mode: string;
  selection: string[];
  dropped: number;
  readOnly: boolean;
};

type FixtureHook = { mode: string; messages: Array<{ t: string; payload: unknown }> };

// eslint-disable-next-line no-restricted-properties
const bridgePort = process.env.OGM_WEB_BRIDGE_PORT ?? '10001';
const bridgeOrigin = `http://127.0.0.1:${bridgePort}`;

test.use({ serviceWorkers: 'block' });

test('fits a tall palette thumbnail within landscape cards', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'both landscape sizes are covered in one Chromium session');
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await openReadyEditor(page, api);
  const card = page.getByRole('button', { name: 'Skeleton' });
  await card.evaluate(async (element) => {
    const image = document.createElement('img');
    image.src =
      'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="200"><rect width="20" height="200" fill="red"/></svg>';
    element.prepend(image);
    await image.decode();
    if (image.naturalWidth !== 20 || image.naturalHeight !== 200) throw new Error('Tall thumbnail did not load');
  });
  for (const viewport of [
    { width: 844, height: 390 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    const bounds = await card.evaluate((element) => {
      const cardRect = element.getBoundingClientRect();
      const image = element.querySelector('img')!;
      const imageRect = image.getBoundingClientRect();
      const labelRect = element.querySelector('span')!.getBoundingClientRect();
      return {
        cardTop: cardRect.top,
        imageTop: imageRect.top,
        imageBottom: imageRect.bottom,
        labelTop: labelRect.top,
        fit: getComputedStyle(image).objectFit,
      };
    });
    expect(bounds.imageTop).toBeGreaterThanOrEqual(bounds.cardTop);
    expect(bounds.imageBottom).toBeLessThanOrEqual(bounds.labelTop);
    expect(bounds.fit).toBe('contain');
  }
});

test('runs the cross-origin editor transaction, undo, and mode flow', async ({ page }, testInfo) => {
  test.slow(); // one test walks load, transaction, undo and play; navigation alone took 13 s on a loaded host
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await openReadyEditor(page, api);
  const before = (await gameState(page))!;
  await page.evaluate(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://third-origin.invalid',
        data: JSON.stringify({ v: 1, id: 'hostile', t: 'editor.picked', payload: { targets: [] } }),
      }),
    );
  });
  await expect.poll(() => gameState(page).then((state) => state?.dropped)).toBe(before.dropped + 1);
  expect(await gameState(page)).toMatchObject({ headRev: before.headRev, selection: before.selection });

  await selectSkeleton(page);
  const canvas = page.getByLabel('Editor canvas');
  if (testInfo.project.name === 'phone') {
    const frame = page.locator('.game-frame');
    await expect(frame).toBeVisible();
    expect(await canvas.boundingBox()).toEqual(await frame.boundingBox());
  }
  await canvas.click({ force: true, position: { x: 180, y: 120 } });
  await expect.poll(() => api.transactions.length).toBe(1);
  expect(api.transactions[0]?.baseRev).toBe(4);
  await expect.poll(() => gameState(page).then((state) => state?.saved)).toBe('saved');

  const tools = toolRail(page);
  await expect(tools.getByRole('button', { name: 'Paint terrain' })).toBeDisabled();
  await expect(tools.getByRole('button', { name: 'Erase' })).toBeDisabled();
  await tools.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => api.transactions.length).toBe(2);
  expect(api.transactions[1]?.label).toContain('Undo');

  if (testInfo.project.name === 'phone') {
    for (const name of ['Select', 'Place', 'Menu']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByLabel('Editor canvas')).toBeAttached();
    await expect(page.locator('[data-focus-zone="editor-inspector"]')).toBeAttached();
  }

  const runningFrame = page.frames().find((frame) => frame.url().startsWith(`${bridgeOrigin}/d/`));
  expect(runningFrame).toBeDefined();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page).toHaveURL(/[?&]mode=play(?:&|$)/);
  await expect(tools).toHaveCount(0);
  await expect
    .poll(() => playFrameState(page), { timeout: 10_000 })
    .toEqual({
      attached: true,
      bridgeState: 'ready',
      mode: 'play',
    });
  expect(page.frames().find((frame) => frame.url().startsWith(`${bridgeOrigin}/d/`))).toBe(runningFrame);
});

test('replays one conflict and becomes read-only on lease loss', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'desktop covers protocol recovery; phone covers responsive acceptance');
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  api.script('conflict', 'success');
  await openReadyEditor(page, api);

  await selectSkeleton(page);
  const canvas = page.getByLabel('Editor canvas');
  await canvas.click({ position: { x: 160, y: 100 } });
  await expect.poll(() => api.attempts.length).toBe(2);
  expect(api.attempts.map(({ baseRev }) => baseRev)).toEqual([4, 9]);

  api.script('lease-lost');
  await canvas.click({ position: { x: 220, y: 140 } });
  await expect.poll(() => api.attempts.length).toBe(3);
  await expect.poll(() => gameState(page).then((state) => state?.readOnly)).toBe(true);
});

test('keeps the tray on screen to place a second piece', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone tray is the one that left the screen (#2345)');
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await openReadyEditor(page, api);
  const canvas = page.getByLabel('Editor canvas');
  await canvas.click({ position: { x: 180, y: 120 } });
  await expect.poll(() => api.transactions.length).toBe(1);
  const tray = (await page.locator('.editor-palette').boundingBox())!;
  expect(tray.y).toBeGreaterThanOrEqual(0);
  expect(tray.y + tray.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.getByRole('button', { name: 'Skeleton' }).click();
  await canvas.click({ position: { x: 220, y: 160 } });
  await expect.poll(() => api.transactions.length).toBe(2);
});

test.describe('carrying a palette piece onto the game with a finger', () => {
  /* A phone has only the finger: the creator presses a piece in the tray, drags it up and lets go over the game
     (ticket 1363). Real touches stay with the piece they started on, which jsdom cannot show. */
  type Point = { x: number; y: number };
  type Box = Point & { width: number; height: number };

  async function dragSkeleton(page: Page, to: Array<(canvas: Box) => Point>) {
    const card = (await page.getByRole('button', { name: 'Skeleton' }).boundingBox())!;
    const canvas = (await page.getByLabel('Editor canvas').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    let last = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [last] });
    for (const target of to.map((step) => step(canvas))) {
      for (let i = 1; i <= 6; i += 1) {
        const point = { x: last.x + ((target.x - last.x) * i) / 6, y: last.y + ((target.y - last.y) * i) / 6 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
      }
      last = target;
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  const overGame = (canvas: Box): Point => ({ x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height * 0.3 });
  const offGame = (canvas: Box): Point => ({ x: canvas.x + 20, y: canvas.y / 2 });

  test('places the piece where the finger lets go over the game', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'touch drags need the phone project');
    await installAuthRoutes(page, { signedIn: true });
    const api = await installGameApi(page);
    await openReadyEditor(page, api);
    await dragSkeleton(page, [overGame]);
    await expect.poll(() => api.transactions.length).toBe(1);
  });

  test('puts the piece back when the finger leaves the game before letting go', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'touch drags need the phone project');
    await installAuthRoutes(page, { signedIn: true });
    const api = await installGameApi(page);
    await openReadyEditor(page, api);
    await dragSkeleton(page, [overGame, offGame]);
    await page.waitForTimeout(1_000);
    expect(api.transactions).toHaveLength(0);
  });
});

async function openReadyEditor(page: Page, api: GameApiFixture): Promise<void> {
  await page.goto('/g/game?mode=edit&test');
  await toolRail(page).getByRole('button', { name: 'Place', exact: true }).click();
  await page.getByRole('button', { name: 'Skeleton' }).click();
  await Promise.all([api.transactionStreamReady, page.getByLabel('Editor canvas').waitFor()]);
}

async function selectSkeleton(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Skeleton' }).click();
  await expect(toolRail(page).getByRole('button', { name: 'Place', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('Place a skeleton', { exact: true })).toBeAttached();
}

function toolRail(page: Page) {
  return page.getByRole('toolbar', { name: 'Tools' });
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

async function playFrameState(page: Page): Promise<{ attached: boolean; bridgeState?: string; mode?: string }> {
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/d/`));
  if (!frame || frame.isDetached()) return { attached: false };

  try {
    const [game, fixture] = await Promise.all([
      gameState(page),
      frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture),
    ]);
    if (frame.isDetached()) return { attached: false };
    return { attached: true, bridgeState: game?.bridgeState, mode: fixture.mode };
  } catch {
    return { attached: false };
  }
}
