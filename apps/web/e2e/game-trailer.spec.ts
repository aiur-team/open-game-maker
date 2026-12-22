import { existsSync, readFileSync } from 'node:fs';
import { devices, expect, test, webkit, type Page } from '@playwright/test';
import sharp from 'sharp';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
test.setTimeout(180_000);

const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string }>;
};

/** Serves the games list with a trailer, and any other given fields, on each game named in `fields`. */
async function mockTrailers(page: Page, fields: Record<string, object>) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands*', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/me/core-commands*', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: { notifications: [] } }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: fixture.games.map((game) =>
          fields[game.id] ? { ...game, trailerUrl: '/fixture-trailer.mp4', ...fields[game.id] } : game,
        ),
      },
    }),
  );
  await page.route('**/fixture-trailer.mp4', (route) =>
    route.fulfill({
      contentType: 'video/mp4',
      body: readFileSync(new URL('./fixtures/tiny.mp4', import.meta.url)),
    }),
  );
}

test('plays the published trailer on selection and removes it on close', async ({ page }) => {
  await mockTrailers(page, { g_1: {} });
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-game-id="g_1"].is-selected')).toBeVisible({ timeout: 90000 });
  const video = page.locator('.game-trailer-layer video');
  await expect(video).toBeVisible({ timeout: 30000 });
  await expect
    .poll(
      () =>
        video.evaluate((element: HTMLVideoElement) => ({
          paused: element.paused,
          error: element.error?.message ?? null,
          ready: element.readyState,
        })),
      { timeout: 15000, message: 'trailer should play' },
    )
    .toMatchObject({ paused: false, error: null });
  await expect(video).toHaveAttribute('loop');
  await expect(video).toHaveCSS('object-fit', 'cover');
  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(video).toHaveCount(0);
});

/** How much the middle of the opened art varies on screen. The cover is one flat colour, so any detail is the trailer. */
async function artDetail(page: Page): Promise<number> {
  const art = (await page.locator('.games-spotlight-media').boundingBox())!;
  const shot = await page.screenshot({
    clip: { x: art.x + art.width / 4, y: art.y + art.height * 0.4, width: art.width / 2, height: art.height / 5 },
  });
  return (await sharp(shot).greyscale().stats()).channels[0]!.stdev;
}

async function expectPictures(page: Page) {
  const coverUrl = 'https://example.test/cover.png';
  await mockTrailers(page, { g_2: { coverUrl, releaseState: 'coming_soon' }, g_3: { coverUrl } });
  // A dismissed entry keeps any game from opening by itself, which would not play its trailer.
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  for (const [id, kind] of [
    ['g_2', 'Coming soon'],
    ['g_3', 'playable'],
  ] as const) {
    await page.locator(`[data-game-id="${id}"] .game-tile`).click();
    const video = page.locator('.game-trailer-layer video');
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => ({ paused: element.paused, muted: element.muted })))
      .toEqual({ paused: false, muted: false });
    await expect.poll(() => artDetail(page), { message: `${kind} trailer should be seen` }).toBeGreaterThan(40);
    // The layer must take its size from the cover, not from the span a Coming soon game greys: WebKit gives that span no
    // width. Chromium forgives it, and CI has only Chromium, so check the box as well as the picture.
    const box = page.locator('.game-trailer-layer');
    expect(await box.evaluate((layer: HTMLElement) => layer.offsetParent?.className)).toBe('game-cover-host');
    await page.getByRole('button', { name: 'Close game' }).click();
  }
}

// Sound without a picture (#3670): a playing video says nothing about what is on screen, so these look at the pixels.
const phones = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];
for (const viewport of [...phones, { width: 1440, height: 900 }]) {
  const title = `shows the trailer while its sound plays at ${viewport.width}x${viewport.height}`;
  const phone = phones.includes(viewport);

  test(title, async ({ page, isMobile }) => {
    test.skip(isMobile !== phone, 'The other project covers this size');
    await page.setViewportSize(viewport);
    await expectPictures(page);
  });

  test(`${title} in WebKit`, async ({ baseURL, isMobile }) => {
    test.skip(isMobile !== phone, 'The other project covers this size');
    test.skip(!existsSync(webkit.executablePath()), 'WebKit is not installed');
    const browser = await webkit.launch({ args: [] });
    try {
      const context = await browser.newContext({
        ...devices[phone ? 'iPhone 13' : 'Desktop Safari'],
        viewport,
        baseURL,
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      });
      await expectPictures(await context.newPage());
    } finally {
      await browser.close();
    }
  });
}
