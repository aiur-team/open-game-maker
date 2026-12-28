import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// Kevin on his iPhone (2026-12-23), the games list with a game open: "trailers and thumbnail area cut off". Images and
// video are never cropped or stretched, and no bar covers content. The fixture trailer is 64x48 (4:3), so a 16:9 box
// that crops it, or one that stretches it, fails here.
test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
test.setTimeout(180_000);

const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string; title: string }>;
};
// Enough games that the open rail scrolls past the top controls and the chat bar.
const games = Array.from({ length: 8 }, (_, index) => {
  const base = fixture.games[index % fixture.games.length]!;
  return { ...base, id: `g_${index + 1}`, title: `${base.title} ${index + 1}`, trailerUrl: '/fixture-trailer.mp4' };
});

async function mockList(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' } }),
  );
  await page.route('**/api/v1/me/executor/thread', (route) =>
    route.fulfill({ json: { conversation_id: 'conv', can_send: true } }),
  );
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands*', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands*', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: { notifications: [] } }));
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games } }));
  await page.route('**/fixture-trailer.mp4', (route) =>
    route.fulfill({ contentType: 'video/mp4', body: readFileSync(new URL('./fixtures/tiny.mp4', import.meta.url)) }),
  );
}

/** The part of the video's own frame drawn on screen, from its box, object-fit and natural size. */
async function drawnTrailer(page: Page) {
  const video = page.locator('.games-spotlight-media video').first();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBeGreaterThan(0);
  return video.evaluate((element: HTMLVideoElement) => {
    const box = element.getBoundingClientRect();
    const fit = getComputedStyle(element).objectFit;
    const sx = box.width / element.videoWidth;
    const sy = box.height / element.videoHeight;
    const scale = fit === 'contain' ? Math.min(sx, sy) : fit === 'cover' ? Math.max(sx, sy) : NaN;
    const [width, height] =
      fit === 'fill' ? [box.width, box.height] : [element.videoWidth * scale, element.videoHeight * scale];
    return {
      videoRatio: element.videoWidth / element.videoHeight,
      drawnRatio: width / height,
      // Share of the drawn frame that falls inside the box: below 1 means the trailer is cropped.
      shown: (Math.min(width, box.width) * Math.min(height, box.height)) / (width * height),
    };
  });
}

const sizes = [
  { width: 844, height: 390 },
  { width: 932, height: 430 },
  { width: 390, height: 844 },
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
];

for (const viewport of sizes) {
  test(`shows the whole trailer at its own ratio at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockList(page);
    await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.games-spotlight')).toBeVisible({ timeout: 90_000 });
    const drawn = await drawnTrailer(page);
    expect(drawn.drawnRatio).toBeCloseTo(drawn.videoRatio, 2);
    expect(drawn.shown).toBeCloseTo(1, 3);
  });
}

type Rect = { top: number; bottom: number; left: number; right: number };
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

for (const viewport of [
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
]) {
  test(`keeps every rail cover clear of the logo and the chat bar at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await mockList(page);
    await page.goto('/all?test&spotlight=g_5', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-game-id="g_5"].is-selected')).toBeVisible({ timeout: 90_000 });
    const chat = page.locator('.executor-chat-bar');
    await expect(chat).toBeVisible();
    const check = async (where: string) => {
      const found = await page.evaluate(() => {
        const rect = (element: Element | null) => {
          const box = element!.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        };
        return {
          logo: rect(document.querySelector('.studio-logo')),
          chat: rect(document.querySelector('.executor-chat-bar')),
          // The part of each cover left on screen once the rail's own scroll box clips it.
          tiles: [...document.querySelectorAll('.games-grid [role="gridcell"] .game-tile')]
            .map((tile) => {
              const box = rect(tile);
              const clip = rect(document.querySelector('.games-grid'));
              const top = Math.max(box.top, clip.top, 0);
              const bottom = Math.min(box.bottom, clip.bottom, innerHeight);
              return { id: tile.closest('[data-game-id]')!.getAttribute('data-game-id'), ...box, top, bottom };
            })
            .filter((tile) => tile.bottom > tile.top && tile.right > tile.left),
        };
      });
      expect(found.tiles.length, `${where}: covers on screen`).toBeGreaterThan(1);
      for (const tile of found.tiles) {
        expect(overlaps(tile, found.chat), `${where}: ${tile.id} under the chat bar`).toBe(false);
        expect(overlaps(tile, found.logo), `${where}: ${tile.id} under the logo`).toBe(false);
      }
    };
    await check('at rest');
    await page.locator('.games-grid').evaluate((rail) => rail.scrollTo({ top: rail.scrollHeight }));
    await check('scrolled to the end');
    await page.locator('.games-grid').evaluate((rail) => rail.scrollTo({ top: rail.scrollHeight / 3 }));
    await check('scrolled part way');
  });
}

// Kevin (2026-12-23): "watching trailer multiple times on game select starts to de-synced audio further each time".
// Sound routed through Web Audio drifted from the picture on each loop in WebKit; it must come from the video element,
// and after loops and re-selects only one trailer may still be playing.
test('plays one trailer with its own sound through loops and re-selects', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const own = window as unknown as { mediaSources: number };
    own.mediaSources = 0;
    const original = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (this: AudioContext, element: HTMLMediaElement) {
      own.mediaSources += 1;
      return original.call(this, element);
    };
  });
  await mockList(page);
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-game-id="g_1"].is-selected')).toBeVisible({ timeout: 90_000 });
  const playing = () =>
    page.evaluate(() => [...document.querySelectorAll('video')].filter((video) => !video.paused).length);
  const trailer = page.locator('.games-spotlight-media video').first();
  await expect.poll(() => trailer.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false);
  // Count five loops: currentTime falls back each time the clip starts over. Headless WebKit on Linux stalls at 0 after
  // the first loop (seen 2026-12-23), so only Chromium counts them; WebKit still checks the players and the sound path.
  if (browserName !== 'webkit')
    await trailer.evaluate(
      (video: HTMLVideoElement) =>
        new Promise<void>((resolve) => {
          let loops = 0;
          let last = video.currentTime;
          const tick = () => {
            if (video.currentTime < last) loops += 1;
            last = video.currentTime;
            if (loops >= 5) resolve();
            else requestAnimationFrame(tick);
          };
          tick();
        }),
    );
  expect(await playing()).toBe(1);
  for (let round = 0; round < 3; round += 1) {
    await page.getByRole('button', { name: 'Close game' }).click();
    await page.locator('[data-game-id="g_2"] .game-tile').click();
    await expect(page.locator('[data-game-id="g_2"].is-selected')).toBeVisible();
    await page.getByRole('button', { name: 'Close game' }).click();
    await page.locator('[data-game-id="g_1"] .game-tile').click();
    await expect(page.locator('[data-game-id="g_1"].is-selected')).toBeVisible();
  }
  // Outgoing trailers fade for 0.6 s, then stop.
  await expect.poll(playing, { timeout: 5_000 }).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { mediaSources: number }).mediaSources)).toBe(0);
});
