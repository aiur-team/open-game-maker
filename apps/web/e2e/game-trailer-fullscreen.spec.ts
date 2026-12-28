import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
test.setTimeout(180_000);

const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string }>;
};

async function openSpotlightWithTrailer(page: Page) {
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
          game.id === 'g_3'
            ? { ...game, coverUrl: 'https://example.test/cover.png', trailerUrl: '/fixture-trailer.mp4' }
            : game,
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
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-game-id="g_3"] .game-tile').click();
  const video = page.locator('.game-trailer-layer video');
  await expect(video).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => ({
        paused: element.paused,
        muted: element.muted,
        ready: element.readyState,
      })),
    )
    .toMatchObject({ paused: false, muted: false });
  return video;
}

async function pictureStats(target: Locator): Promise<{ detail: number; colour: number }> {
  const box = (await target.boundingBox())!;
  const shot = await target.page().screenshot({
    clip: { x: box.x + box.width / 4, y: box.y + box.height * 0.4, width: box.width / 2, height: box.height / 5 },
  });
  const rgb = await sharp(shot).removeAlpha().raw().toBuffer();
  let colour = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    colour = Math.max(colour, Math.abs(rgb[i]! - rgb[i + 1]!), Math.abs(rgb[i + 1]! - rgb[i + 2]!));
  }
  return { detail: (await sharp(shot).stats()).channels[0]!.stdev, colour };
}

type Rect = { x: number; y: number; width: number; height: number };
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const viewports = [
  { width: 390, height: 844, rotated: 'true' },
  { width: 844, height: 390, rotated: 'false' },
  { width: 469, height: 667, rotated: 'true' },
  { width: 867, height: 669, rotated: 'false' },
] as const;

for (const viewport of viewports) {
  test(`opens full screen with the same video and picture at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const inlineVideo = await openSpotlightWithTrailer(page);

    const trigger = page.getByRole('button', { name: 'Full screen' });
    const closeGame = page.getByRole('button', { name: 'Close game' });
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveText('');
    const triggerBox = (await trigger.boundingBox())!;
    const closeBox = (await closeGame.boundingBox())!;
    const mediaBox = (await page.locator('.games-spotlight-media').boundingBox())!;
    expect(overlaps(triggerBox, closeBox)).toBe(false);
    expect(triggerBox.width).toBeCloseTo(closeBox.width, 1);
    expect(triggerBox.height).toBeCloseTo(closeBox.height, 1);
    expect(triggerBox.y + triggerBox.height / 2).toBeGreaterThan(mediaBox.y + mediaBox.height / 2);

    await inlineVideo.evaluate((element: HTMLVideoElement) => {
      (window as unknown as { __fsTrailer?: HTMLVideoElement }).__fsTrailer = element;
    });

    await trigger.click();
    const dialog = page.getByRole('dialog', { name: /full screen/i });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-rotated', viewport.rotated);

    const fsVideo = dialog.locator('video');
    await expect(fsVideo).toHaveCSS('object-fit', 'contain');
    const state = await fsVideo.evaluate((element: HTMLVideoElement) => ({
      sameElement: element === (window as unknown as { __fsTrailer?: HTMLVideoElement }).__fsTrailer,
      paused: element.paused,
      muted: element.muted,
    }));
    expect(state).toEqual({ sameElement: true, paused: false, muted: false });

    const stageBox = (await dialog.locator('.ogm-trailer-fs-stage').boundingBox())!;
    expect(stageBox.width).toBeCloseTo(viewport.width, 0);
    expect(stageBox.height).toBeCloseTo(viewport.height, 0);

    await expect
      .poll(async () => (await pictureStats(dialog.locator('.ogm-trailer-fs-video'))).detail)
      .toBeGreaterThan(40);
    await expect
      .poll(async () => (await pictureStats(dialog.locator('.ogm-trailer-fs-video'))).colour)
      .toBeGreaterThan(200);

    // Tap shows pause, close, progress line and exit full screen; Close returns the same video to the page.
    await dialog.locator('.ogm-trailer-fs-stage').click();
    await expect(dialog.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(dialog.getByRole('slider', { name: 'Trailer progress' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Full screen' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();

    await expect(dialog).toHaveCount(0);
    const returned = await page.locator('.game-trailer-layer video').evaluate((element: HTMLVideoElement) => ({
      sameElement: element === (window as unknown as { __fsTrailer?: HTMLVideoElement }).__fsTrailer,
      paused: element.paused,
      muted: element.muted,
    }));
    expect(returned).toEqual({ sameElement: true, paused: false, muted: false });
  });
}

test('closes full screen cleanly on browser Back and when the screen turns', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
  await page.setViewportSize({ width: 469, height: 667 });
  await openSpotlightWithTrailer(page);

  await page.getByRole('button', { name: 'Full screen' }).click();
  const dialog = page.getByRole('dialog', { name: /full screen/i });
  await expect(dialog).toBeVisible();

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-game-id="g_3"].is-selected')).toBeVisible();
  await expect(page.locator('.game-trailer-layer video')).toBeVisible();

  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 667, height: 469 });
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.game-trailer-layer video')).toBeVisible();
});
