import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

/* Issue 4414: the Menu button over a game takes a tap up to 12px outside its drawn box, and no further. */
test.use({ serviceWorkers: 'block', hasTouch: true });

let bundle: Buffer;

test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/solo-sdk-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  bundle = Buffer.from(result.outputFiles[0]!.contents);
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'a finger on a phone');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  const served = (type: string, body: string | Buffer) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
    body,
  });
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill(served('text/html', '<html><body><script type="module" src="./game.js"></script></body></html>')),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/game.js', (route) =>
    route.fulfill(served('text/javascript', bundle)),
  );
});

for (const [width, height] of [
  [667, 375],
  [844, 390],
] as const) {
  test(`Menu takes a tap 12px outside it and leaves one 30px away to the game, ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/g/game?test');
    await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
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
}
