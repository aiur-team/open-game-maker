import { fileURLToPath } from 'node:url';

import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });

const logo = '/__fixture__/goblin-logo.webp';
const cover = '/proto/art/goblin-fight.webp';
const logoFile = fileURLToPath(
  new URL('../../../docs/design/ux-canvas/project/previews/goblin-cellar-logo.webp', import.meta.url),
);
const source = [{ path: logo, width: 1600 }];
const optimizedLogo = { width: 1600, height: 900, sources: { avif: source, webp: source, png: source } };
const art = [{ path: cover, width: 1600 }];
const optimizedCover = { width: 1600, height: 900, sources: { avif: art, webp: art, png: art } };
const base = {
  ownerId: 'u1',
  repo: null,
  createdAt: '2026-11-01T00:00:00Z',
  canEdit: true,
  coverUrl: cover,
  logoUrl: logo,
  publishedReleaseId: 'release',
};
const games = [
  { ...base, id: 'soon', title: 'Soon Goblin', releaseState: 'coming_soon', updatedAt: '2026-12-04T00:00:00Z' },
  {
    ...base,
    id: 'optimized',
    title: 'Optimized Goblin',
    releaseState: 'coming_soon',
    logoImage: optimizedLogo,
    coverImage: optimizedCover,
    updatedAt: '2026-12-03T00:00:00Z',
  },
  {
    ...base,
    id: 'heading',
    title: 'Painted Goblin',
    releaseState: 'coming_soon',
    logoInArt: true,
    logoMeta: { aiGenerated: false, source: 'fixture' },
    updatedAt: '2026-12-02T00:00:00Z',
  },
  { ...base, id: 'released', title: 'Released Goblin', releaseState: 'released', updatedAt: '2026-12-01T00:00:00Z' },
  {
    ...base,
    id: 'bare',
    title: 'Bare Goblin',
    releaseState: 'coming_soon',
    coverUrl: null,
    logoUrl: null,
    updatedAt: '2026-11-30T00:00:00Z',
  },
];

async function protectNetwork(page: Page) {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
}

async function setupList(page: Page, testInfo: TestInfo) {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1180, height: 820 },
  );
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games } }));
  await page.route(`**${logo}`, (route) => route.fulfill({ path: logoFile, contentType: 'image/webp' }));
  await protectNetwork(page);
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
}

async function snapshot(page: Page, testInfo: TestInfo, state: string) {
  await page.screenshot({ path: testInfo.outputPath(`${state}.png`), animations: 'disabled' });
}

async function expectHalfSaturated(logoImage: Locator) {
  await expect.poll(() => logoImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(logoImage).toHaveCSS('filter', /saturate\(0\.5\)/);
  const ancestorFilters = await logoImage.evaluate((image) => {
    const filters: string[] = [];
    for (
      let parent = image.parentElement;
      parent && !parent.classList.contains('game-cover');
      parent = parent.parentElement
    )
      filters.push(getComputedStyle(parent).filter);
    return filters;
  });
  expect(ancestorFilters.join(' ')).not.toContain('grayscale');
}

test('half saturates direct and responsive logos in the list while preserving art and badge', async ({
  page,
}, testInfo) => {
  await setupList(page, testInfo);
  const direct = page.getByRole('button', { name: 'Soon Goblin: Coming soon' });
  const optimized = page.getByRole('button', { name: 'Optimized Goblin: Coming soon' });
  await expect(direct).toBeVisible();
  await direct.locator('.game-logo').evaluate((image: HTMLImageElement) => image.decode());
  await snapshot(page, testInfo, 'list');
  await expectHalfSaturated(direct.locator('.game-logo'));
  await expect(direct.locator('.game-cover')).toHaveCSS('filter', 'none');
  await expect(optimized.locator('picture.game-display-picture > .game-logo')).toHaveCount(1);
  await expectHalfSaturated(optimized.locator('.game-logo'));
  await expect(direct.locator('.game-cover-image')).toHaveCSS('filter', 'grayscale(1)');
  await expect(optimized.locator('picture.game-display-picture > .game-cover-image')).toHaveCSS(
    'filter',
    'grayscale(1)',
  );
  const bare = page.getByRole('button', { name: 'Bare Goblin: Coming soon' });
  await expect(bare.locator('.game-cover-placeholder')).toHaveCSS('filter', 'grayscale(1)');
  await expect(direct.locator('.game-new-badge')).toHaveCSS('filter', 'none');
  const released = page.getByRole('button', { name: 'Released Goblin' }).locator('.game-logo');
  await expect(released).not.toHaveCSS('filter', /saturate/);
});

test('half saturates the opened spotlight logo', async ({ page }, testInfo) => {
  await setupList(page, testInfo);
  await page.getByRole('button', { name: 'Soon Goblin: Coming soon' }).click();
  const spotlight = page.locator('.games-spotlight');
  const image = spotlight.locator('.games-spotlight-media .game-logo');
  await expect(image).toBeVisible();
  await image.evaluate((element: HTMLImageElement) => element.decode());
  await snapshot(page, testInfo, 'spotlight');
  await expectHalfSaturated(image);
  await expect(spotlight.locator('.games-spotlight-media .game-cover-image')).toHaveCSS('filter', 'grayscale(1)');
  await expect(spotlight.locator('.game-new-badge')).toHaveCSS('filter', 'none');
});

for (const theme of ['dark', 'light'])
  test(`Coming soon has its own tag colour, never New's, in ${theme}`, async ({ page }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
    await setupList(page, testInfo);
    const colour = (tag: Locator) => tag.evaluate((element) => getComputedStyle(element).backgroundColor);
    const soon = page.getByRole('button', { name: 'Soon Goblin: Coming soon' });
    const quiet = await colour(soon.locator('.game-new-badge'));
    expect(quiet).not.toBe(await colour(page.getByRole('button', { name: 'Released Goblin' }).getByText('New')));
    await snapshot(page, testInfo, `tags-${theme}`);
    await soon.click();
    const opened = page.locator('.games-spotlight .game-new-badge');
    await expect(opened).toHaveText('Coming soon');
    expect(await colour(opened)).toBe(quiet);
    await snapshot(page, testInfo, `tags-opened-${theme}`);
  });

test('half saturates the separate detail heading logo', async ({ page }, testInfo) => {
  await setupList(page, testInfo);
  await page.getByRole('button', { name: 'Painted Goblin: Coming soon' }).click();
  const image = page.getByRole('heading', { name: 'Painted Goblin' }).locator('.games-detail-logo');
  await expect(image).toBeVisible();
  await image.evaluate((element: HTMLImageElement) => element.decode());
  await snapshot(page, testInfo, 'detail');
  await expectHalfSaturated(image);
});

test('half saturates the loading logo for a coming-soon game', async ({ page }, testInfo) => {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1180, height: 820 },
  );
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: { ...base, id: 'game', title: 'Goblin Cellar', releaseState: 'coming_soon', logoImage: optimizedLogo },
    }),
  );
  let releaseDesign!: () => void;
  const designHeld = new Promise<void>((resolve) => {
    releaseDesign = resolve;
  });
  await page.route('**/api/v1/games/game/branches/main/design', async (route) => {
    await designHeld;
    await route.fallback().catch(() => undefined);
  });
  await page.route(`**${logo}`, (route) => route.fulfill({ path: logoFile, contentType: 'image/webp' }));
  await protectNetwork(page);
  try {
    await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
    const image = page.locator('.game-loading-logo');
    await expect(image).toBeVisible();
    await image.evaluate((element: HTMLImageElement) => element.decode());
    await snapshot(page, testInfo, 'loading');
    await expect(page.locator('.game-loading-logo-area > picture')).toHaveCount(1);
    await expect(page.locator('.game-loading-cover')).toHaveCSS('filter', 'blur(18px)');
    await expectHalfSaturated(image);
  } finally {
    releaseDesign();
  }
});

test('half saturates a coming-soon logo used as a catalogue thumbnail', async ({ page }, testInfo) => {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1180, height: 820 },
  );
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games/soon', (route) => route.fulfill({ json: { ...games[0], coverUrl: null } }));
  await page.route('**/api/v1/games/soon/assets/allowlist', (route) => route.fulfill({ json: { assets: [] } }));
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({ json: { categories: [], assets: [], trail: [], packs: {}, nextCursor: null } }),
  );
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
  await page.route(`**${logo}`, (route) => route.fulfill({ path: logoFile, contentType: 'image/webp' }));
  await protectNetwork(page);
  await page.goto('/all/catalogue?game=soon', { waitUntil: 'domcontentloaded' });
  const image = page.locator('.asset-browser-game img');
  await expect(image).toBeVisible();
  await image.evaluate((element: HTMLImageElement) => element.decode());
  await snapshot(page, testInfo, 'catalogue-thumbnail');
  await expectHalfSaturated(image);
});

test('half saturates a coming-soon logo in the useful-for-a-game picker', async ({ page }, testInfo) => {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1180, height: 820 },
  );
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [{ ...games[0], coverUrl: null }] } }));
  await page.route('**/api/catalog/assets/sword', (route) =>
    route.fulfill({
      json: {
        id: 'sword',
        title: 'Sword',
        kind: null,
        pack: { id: 'pack', title: 'Pack' },
        license: 'CC0',
        rights: { uses: [], attribution: null },
        aiGenerated: false,
        usedIn: [],
        previews: {},
      },
    }),
  );
  await page.route(`**${logo}`, (route) => route.fulfill({ path: logoFile, contentType: 'image/webp' }));
  await protectNetwork(page);
  await page.goto('/all/catalogue/asset/sword', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Useful for a game' }).click();
  const image = page.getByRole('button', { name: 'Soon Goblin' }).locator('img');
  await expect(image).toBeVisible();
  await image.evaluate((element: HTMLImageElement) => element.decode());
  await snapshot(page, testInfo, 'game-picker');
  await expectHalfSaturated(image);
});
