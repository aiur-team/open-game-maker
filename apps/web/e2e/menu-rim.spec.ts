import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

/* Issue 4414: the Menu button over a game takes a tap up to 12px outside its drawn box, and no further. */
test.use({ serviceWorkers: 'block', hasTouch: true });

const bundles: Record<string, Buffer> = {};

test.beforeAll(async () => {
  for (const game of ['solo-sdk-game', 'own-touches-game']) {
    const result = await build({
      entryPoints: [fileURLToPath(new URL(`./fixtures/${game}.ts`, import.meta.url))],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      define: { __GM_BUILD__: '"test"' },
      write: false,
    });
    bundles[game] = Buffer.from(result.outputFiles[0]!.contents);
  }
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'a finger on a phone');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
});

async function open(page: Page, game: string): Promise<void> {
  const served = (type: string, body: string | Buffer) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
    body,
  });
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill(served('text/html', '<html><body><script type="module" src="./game.js"></script></body></html>')),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/game.js', (route) =>
    route.fulfill(served('text/javascript', bundles[game]!)),
  );
  await page.goto('/g/game?test');
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
}

for (const [width, height] of [
  [667, 375],
  [844, 390],
] as const) {
  test(`Menu takes a tap 12px outside it and leaves one 30px away to the game, ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'solo-sdk-game');
    const orb = page.getByRole('button', { name: 'Menu', exact: true });
    const paused = page.getByRole('dialog', { name: 'Paused' });
    await expect(orb).toBeVisible();
    await gameFrame(page)!.evaluate(() => {
      const game = window as Window & { __taps?: number };
      game.__taps = 0;
      window.addEventListener('pointerdown', () => (game.__taps! += 1), true);
    });
    const taps = () => gameFrame(page)!.evaluate(() => (window as Window & { __taps?: number }).__taps);
    const { x, y, width: w, height: h } = (await orb.boundingBox())!;
    const [cx, cy] = [x + w / 2, y + h / 2];
    const beside = (away: number) => [
      { x: x - away, y: cy },
      { x: cx, y: y + h + away },
    ];
    /* What is under the exact point: a browser's own snapping of a finger to a near button does not count. */
    const under = (point: { x: number; y: number }) =>
      page.evaluate(({ x, y }) => {
        const found = document.elementFromPoint(x, y);
        return found?.tagName === 'IFRAME' ? 'game' : found?.closest('button')?.getAttribute('aria-label');
      }, point);

    const rim = [...beside(11.5), { x: cx, y: y - 11.5 }, { x: x + w + 11.5, y: cy }];
    for (const point of rim) expect(await under(point), JSON.stringify(point)).toBe('Menu');
    for (const point of beside(30)) expect(await under(point), JSON.stringify(point)).toBe('game');

    await expect(async () => {
      const [left] = beside(30);
      await page.touchscreen.tap(left!.x, left!.y);
      expect(await taps()).toBeGreaterThan(0);
    }).toPass();
    await expect(paused).toBeHidden();

    for (const point of rim) {
      await page.touchscreen.tap(point.x, point.y);
      await expect(paused, JSON.stringify(point)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(paused).toBeHidden();
    }
  });

  test(`between Menu and a button of a game with its own touches the nearer one takes the tap, ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'own-touches-game');
    const orb = page.getByRole('button', { name: 'Menu', exact: true });
    const paused = page.getByRole('dialog', { name: 'Paused' });
    const fire = page.locator('[data-action="fire"]');
    await expect(fire).toBeVisible();
    /* On the page, as the host may draw the button anew. */
    await page.evaluate(() => {
      const counted = window as Window & { __fired?: number };
      counted.__fired = 0;
      const count = ({ target }: Event) => {
        if (target instanceof Element && target.closest('[data-action="fire"]')) counted.__fired! += 1;
      };
      window.addEventListener('pointerdown', count, true);
    });
    const fired = () => page.evaluate(() => (window as Window & { __fired?: number }).__fired);
    const menu = (await orb.boundingBox())!;
    const below = (await fire.boundingBox())!;
    const [cx, cy] = [menu.x + menu.width / 2, menu.y + menu.height / 2];
    const edge = menu.y + menu.height;
    expect(below.y - edge).toBeCloseTo(12, 0);

    /* First, as Escape below puts the controls away until the next touch. */
    for (const y of [edge + 7.5, edge + 11.5]) {
      const before = await fired();
      await page.touchscreen.tap(cx, y);
      await expect.poll(fired, { message: `${y}` }).toBe(before! + 1);
      await expect(paused).toBeHidden();
    }

    for (const point of [
      { x: menu.x - 11.5, y: cy },
      { x: menu.x + menu.width + 11.5, y: cy },
      { x: cx, y: menu.y - 11.5 },
      { x: cx, y: edge + 5 },
    ]) {
      await page.touchscreen.tap(point.x, point.y);
      await expect(paused, JSON.stringify(point)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(paused).toBeHidden();
    }
    expect(await fired()).toBe(2);
  });
}
