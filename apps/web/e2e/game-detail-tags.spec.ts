import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

// Portrait keeps one row and landscape wraps (GamesLandscape, #2551). Every tag keeps a distinct icon.
// The tag and genre lists are the published games' manifests.
const games = [
  {
    id: 'g_restorebound',
    slug: 'restorebound',
    title: 'RestoreBound',
    tagline:
      'An Earthbound-inspired turn-based RPG opening: Lygon kidnaps your brother and sister, so you go get them back.',
    tags: ['Pixel art', 'Turn-based', 'Story', 'Single player'],
    choices: { genre: ['RPG', 'Adventure'] },
    stats: { plays: 1 },
  },
  { id: 'g_dusk', slug: 'dusk-helm', title: 'Dusk Helm', choices: { genre: ['rpg', 'roguelike', 'adventure'] } },
  {
    id: 'g_blobs',
    slug: 'blobs',
    title: 'Blobs VS Blocks',
    tagline: 'Match blobs, clear blocks, and build big combos solo or against friends.',
    tags: ['Versus', 'Cozy', 'Solo', 'Multiplayer'],
  },
].map((game, index) => ({
  ownerId: 'u1',
  canEdit: true,
  repo: null,
  coverUrl: 'https://example.test/cover.png',
  publishedReleaseId: null,
  createdAt: '2026-11-01T05:00:00Z',
  updatedAt: `2026-11-0${3 - index}T05:00:00Z`,
  ...game,
}));

async function openDetail(page: Page, id: string, entries = games) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: entries } }));
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands*', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/me/core-commands*', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: { notifications: [] } }));
  await page.goto(`/all?test&spotlight=${id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('list', { name: 'Tags' })).toBeVisible({ timeout: 90_000 });
}

test('a maximum-length wide description fits on two phone lines', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'this case sets its own viewport');
  await page.setViewportSize({ width: 320, height: 720 });
  await openDetail(
    page,
    'g_restorebound',
    games.map((game) => (game.id === 'g_restorebound' ? { ...game, tagline: 'W'.repeat(30) } : game)),
  );
  const description = page.locator('.games-tagline');
  const dimensions = await description.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(dimensions.scrollHeight, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.clientHeight + 1);
  expect(dimensions.scrollWidth, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.clientWidth + 1);
});

/** The tags a player can see: inside the list's clipped box, with their icon markup and top edge. */
function shownTags(page: Page) {
  return page.getByRole('list', { name: 'Tags' }).evaluate((list) => {
    const box = list.getBoundingClientRect();
    return [...list.children].flatMap((item) => {
      const rect = item.getBoundingClientRect();
      if (rect.top >= box.bottom - 1 || rect.height === 0) return [];
      return [
        {
          label: item.textContent,
          top: Math.round(rect.top),
          clipped: rect.bottom > box.bottom + 1,
          horizontallyClipped:
            rect.left < Math.max(0, box.left) - 1 || rect.right > Math.min(window.innerWidth, box.right) + 1,
          icon: item.querySelector('.icon')!.innerHTML,
        },
      ];
    });
  });
}

for (const { width, height, wraps } of [
  { width: 390, height: 844, wraps: false },
  { width: 844, height: 390, wraps: true },
]) {
  for (const game of games) {
    test(`${game.title} fits distinct tag icons at ${width}x${height}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await openDetail(page, game.id);
      const tags = await shownTags(page);
      expect(tags.length).toBeGreaterThan(0);
      const rows = new Set(tags.map(({ top }) => top)).size;
      if (!wraps) {
        expect(rows, JSON.stringify(tags)).toBe(1);
      } else {
        const list = page.getByRole('list', { name: 'Tags' });
        expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
        if (game.id === 'g_restorebound') expect(rows).toBeGreaterThan(1);
      }
      // #4101: Play is the triangle alone and Edit the pencil alone; the words are their accessible names.
      for (const [name, text] of [
        ['Play', ''],
        ['Edit', ''],
      ]) {
        const button = page.getByRole('button', { name, exact: true });
        await expect(button.locator('svg')).toBeVisible();
        await expect(button).toHaveText(text);
      }
      await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCSS(
        'box-shadow',
        /0px 12px 30px -10px/,
      );
      expect(tags.filter(({ clipped }) => clipped)).toEqual([]);
      expect(new Set(tags.map(({ icon }) => icon)).size, JSON.stringify(tags.map(({ label }) => label))).toBe(
        tags.length,
      );
    });
  }
}

test('RestoreBound leads with its genres and keeps the other games in list order on a 390x844 phone', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openDetail(page, 'g_restorebound');
  expect((await shownTags(page)).map(({ label }) => label).slice(0, 3)).toEqual(['Single player', 'RPG', 'Adventure']);
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  const cells = page.locator('.games-grid [role="gridcell"]');
  await expect(cells).toHaveCount(3);
  const positions = await cells.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
  expect(positions[0]).toBeLessThan(positions[1]!);
  expect(positions[1]).toBeLessThan(positions[2]!);
  await expect(cells.last()).toHaveClass(/is-selected/);
});
