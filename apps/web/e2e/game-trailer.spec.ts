import { existsSync, readFileSync } from 'node:fs';
import { devices, expect, test, webkit, type Locator, type Page } from '@playwright/test';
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
  await expect(video).toHaveCSS('object-fit', 'contain');
  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(video).toHaveCount(0);
});

/**
 * What the middle of an opened game's art shows on screen. The cover is one flat colour, so any detail is the trailer.
 * Colour is the widest gap between red, green and blue in one pixel. Averages would not do: this fixture's are equal.
 */
async function artOnScreen(media: Locator): Promise<{ detail: number; colour: number }> {
  const art = (await media.boundingBox())!;
  const shot = await media.page().screenshot({
    clip: { x: art.x + art.width / 4, y: art.y + art.height * 0.4, width: art.width / 2, height: art.height / 5 },
  });
  const rgb = await sharp(shot).removeAlpha().raw().toBuffer();
  let colour = 0;
  for (let i = 0; i < rgb.length; i += 3)
    colour = Math.max(colour, Math.abs(rgb[i]! - rgb[i + 1]!), Math.abs(rgb[i + 1]! - rgb[i + 2]!));
  return { detail: (await sharp(shot).stats()).channels[0]!.stdev, colour };
}

async function expectInColour(media: Locator, what: string) {
  await expect
    .poll(async () => (await artOnScreen(media)).detail, { message: `${what} should be seen` })
    .toBeGreaterThan(40);
  // The fixture's strongest pixel has a gap of 255. At half its saturation that is 127.
  await expect
    .poll(async () => (await artOnScreen(media)).colour, { message: `${what} should be in full colour` })
    .toBeGreaterThan(200);
}

/** Opens the list with a Coming soon game (g_2) and a playable one (g_3), both with a trailer and neither open yet. */
async function openList(page: Page) {
  const coverUrl = 'https://example.test/cover.png';
  await mockTrailers(page, { g_2: { coverUrl, releaseState: 'coming_soon' }, g_3: { coverUrl } });
  // A dismissed entry keeps any game from opening by itself, which would not play its trailer.
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
}

async function expectPictures(page: Page) {
  await openList(page);
  for (const [id, kind] of [
    ['g_2', 'Coming soon'],
    ['g_3', 'playable'],
  ] as const) {
    await page.locator(`[data-game-id="${id}"] .game-tile`).click();
    const video = page.locator('.game-trailer-layer video');
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => ({ paused: element.paused, muted: element.muted })))
      .toEqual({ paused: false, muted: false });
    await expectInColour(page.locator('.games-spotlight-media'), `${kind} trailer`);
    // The layer must take its size from the cover, not from the span around it: WebKit gives that span no width if it
    // has a filter. Chromium forgives it, and CI has only Chromium, so check the box as well as the picture.
    const box = page.locator('.game-trailer-layer');
    expect(await box.evaluate((layer: HTMLElement) => layer.offsetParent?.className)).toBe('game-cover-host');
    await page.getByRole('button', { name: 'Close game' }).click();
  }
}

test("keeps a Coming soon trailer's last frame in colour while the next game opens", async ({ page, isMobile }) => {
  test.skip(isMobile, 'Only the landscape panel holds the last frame');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openList(page);
  await page.locator('[data-game-id="g_2"] .game-tile').click();
  await expectInColour(page.locator('.games-spotlight-media'), 'trailer');
  // Hold the 300 ms fade at its start, long enough to look at it on a slow runner.
  await page.addStyleTag({ content: '.game-cell-exiting { animation-play-state: paused !important; }' });
  await page.evaluate(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) =>
      original(callback, delay === 300 ? 60_000 : delay, ...args)) as typeof window.setTimeout;
  });
  await page.locator('[data-game-id="g_3"] .game-tile').click();
  const outgoing = page.locator('[data-spotlight-game-id="g_2"].game-cell-exiting');
  await expect(outgoing.locator('canvas.is-held')).toBeAttached();
  await expectInColour(outgoing.locator('.games-spotlight-media'), 'held frame');
});

// Sound without a picture (#3670): a playing video says nothing about what is on screen, so these look at the pixels.
const phones = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
];
for (const viewport of [...phones, { width: 1440, height: 900 }]) {
  const title = `shows the trailer's picture at ${viewport.width}x${viewport.height}`;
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
