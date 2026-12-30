import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// Ticket 4819: the list and the opened game stand where their approved boards draw them. `gm design parity` cannot hold
// a part's place while the part is known for its colour, so the boards' own boxes are checked here.
test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });

const maker = { ownerId: 'u1', canPlay: true, canEdit: true, canManageAccess: true, canManageRelease: true };
const games = [
  {
    ...maker,
    id: 'g_blobs',
    slug: 'blobs',
    title: 'Blobs VS Blocks',
    tagline: 'Squish, stack and bounce your blobs past the blocks before they box you in.',
    choices: { genre: ['puzzle'] },
    tags: ['versus', 'online'],
    stats: { plays: 42, version: '14.2.0' },
    createdAt: '2026-11-24T12:00:00.000Z',
    repo: null,
  },
  {
    ...maker,
    id: 'g_cellar',
    slug: 'goblin-cellar',
    title: 'Goblin Cellar',
    tagline: 'Build a dungeon and escape.',
    choices: { genre: ['RPG', 'battle'] },
    tags: ['solo', 'cozy', 'epic', 'Toy 3D', 'dungeon'],
    stats: { plays: 1400, version: '126.0.0' },
    createdAt: '2026-11-22T12:00:00.000Z',
    repo: null,
  },
  // The board has four games. A library that fits in one row opens its first game by itself.
  { ...maker, id: 'g_a', slug: 'a', title: 'Game A', createdAt: '2026-11-21T12:00:00.000Z', repo: null },
  { ...maker, id: 'g_b', slug: 'b', title: 'Game B', createdAt: '2026-11-20T12:00:00.000Z', repo: null },
];

type Box = [x: number, y: number, width: number, height: number];
const LOGO = '.studio-logo img';
const MENU = "button[aria-label='Menu']";

/**
 * Each board's own boxes, in pixels, as `gm design parity` measures them, held to its 2px: browsers round the width of
 * text differently.
 */
const boards: Array<{ board: string; size: [number, number]; path: string; boxes: Record<string, Box> }> = [
  {
    board: 'Games.dc.html',
    size: [390, 844],
    path: '/all',
    boxes: {
      [LOGO]: [14, 14.4, 66.7, 40],
      [MENU]: [332, 15, 44, 44],
      "[data-game-id='g_blobs'] .game-cover": [14, 64, 362, 203.6],
      '.games-new': [310, 756, 64, 64],
    },
  },
  {
    board: 'Games.dc.html',
    size: [844, 390],
    path: '/all',
    boxes: {
      [LOGO]: [14, 12.4, 56.7, 34],
      [MENU]: [786, 10, 44, 44],
      "[data-game-id='g_blobs'] .game-cover": [14, 56, 402, 226.1],
      '.games-new': [764, 302, 64, 64],
    },
  },
  {
    board: 'GamesOpen.dc.html',
    size: [390, 844],
    path: '/all?spotlight=g_blobs',
    boxes: {
      [LOGO]: [14, 14.4, 66.7, 40],
      [MENU]: [332, 15, 44, 44],
      '.games-spotlight-media': [14, 64, 362, 203.6],
      '.games-close': [326, 74, 40, 40],
      '.games-title-row h1': [28, 279.6, 334, 26.4],
      '.games-plays-pill': [106.5, 314, 95.2, 28],
      '.games-tagline': [28, 352, 334, 39.2],
      '.games-play': [28, 439.2, 132, 50],
      '.games-edit': [170, 439.2, 132, 50],
      '.games-settings': [312, 439.2, 50, 50],
    },
  },
  {
    board: 'GamesLandscape.dc.html',
    size: [844, 390],
    path: '/all?spotlight=g_cellar',
    boxes: {
      '.games-spotlight-media': [287, 0, 557, 390],
      '.games-close': [794, 10, 40, 40],
      '.games-title-row h1': [16, 66.8, 255, 24.2],
      '.games-plays-pill': [102.3, 99, 105.4, 28],
      '.games-tagline': [16, 139, 255, 18.2],
      '.games-detail-tags': [16, 169.2, 255, 96],
      '.games-play': [16, 277.2, 96.5, 46],
      '.games-edit': [120.5, 277.2, 96.5, 46],
      '.games-settings': [225, 277.2, 46, 46],
    },
  },
  {
    board: 'GamesLandscape.dc.html',
    size: [1440, 900],
    path: '/all?spotlight=g_cellar',
    boxes: {
      [LOGO]: [14, 12.4, 56.7, 34],
      [MENU]: [1382, 10, 44, 44],
      '.games-spotlight-media': [394, 56, 1032, 608.4],
      '.games-close': [1364, 70, 48, 48],
      '.games-title-row h1': [416, 682.4, 788.3, 35.2],
      '.games-plays-pill': [1298.6, 686, 105.4, 28],
      '.games-tagline': [416, 729.6, 988, 22.4],
      '.games-detail-tags': [416, 764, 988, 32],
      '.games-play': [416, 808, 456, 56],
      '.games-edit': [882, 808, 456, 56],
      '.games-settings': [1348, 808, 56, 56],
    },
  },
];

async function open(page: Page, path: string) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games } }));
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
}

for (const { board, size, path, boxes } of boards) {
  const [width, height] = size;
  test(`${path} stands on ${board} at ${width}x${height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    await page.setViewportSize({ width, height });
    await open(page, path);
    await expect(page.locator(Object.keys(boxes).at(-1)!)).toBeVisible({ timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const off = () =>
      page.evaluate((expected) => {
        const failures: string[] = [];
        for (const [selector, box] of Object.entries(expected)) {
          const rect = document.querySelector(selector)?.getBoundingClientRect();
          const found = rect ? [rect.x, rect.y, rect.width, rect.height] : [];
          if (!rect || box.some((value, index) => Math.abs(value - found[index]!) > 2))
            failures.push(
              `${selector}: board ${box.join(', ')}; app ${found.map((value) => value.toFixed(1)).join(', ')}`,
            );
        }
        return failures;
      }, boxes);
    await expect.poll(off, { timeout: 15_000 }).toEqual([]);
  });
}

test('the sideways opened game hides the top bar until its X closes it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the case sets its own viewport');
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page, '/all?spotlight=g_cellar');
  const close = page.getByRole('button', { name: 'Close game' });
  await expect(close).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.studio-logo')).toBeHidden();
  await expect(page.locator(MENU)).toBeHidden();
  // Escape is also what a controller's B and Start send.
  await page.keyboard.press('Escape');
  await expect(page.locator('.games-spotlight')).toHaveCount(0);
  await expect(page.locator('.studio-logo')).toBeVisible();
  await expect(page.locator(MENU)).toBeVisible();

  // A menu opened upright stays when the phone turns.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-game-id="g_cellar"] .game-tile').click();
  await expect(close).toBeVisible();
  await page.locator(MENU).click();
  await expect(page.locator('.studio-menu-tray')).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.studio-menu-tray')).toBeVisible();
});
