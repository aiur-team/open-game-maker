import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { artifactShot } from './support/artifact-shot';
import { installMenuData } from './support/game-menu-data';
import { installGameApi } from './support/mock-game-api';

/* #3645: the game settings grid opens the game's allowed assets, from the games list and from the editor's menu. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

const sizes = [
  [390, 844],
  [844, 390],
  [1440, 900],
] as const;
/* The board's own game, cover and people (docs/design/ux-canvas/project/GameSettings.dc.html). */
const game = {
  id: 'game',
  ownerId: 'u1',
  title: 'Blobs VS Blocks',
  canPlay: true,
  canEdit: true,
  canManageAccess: true,
  coverUrl: '/api/v1/games/game/cover.png',
  creatorName: 'Kim',
  stats: { plays: 12 },
  repo: null,
  createdAt: '2026-12-01T00:00:00Z',
};
const people = ['kim', 'ben', 'cleo', 'dev', 'eve'].map((name) => ({
  email: `${name}@example.test`,
  name,
  userId: name === 'kim' ? 'u1' : name,
  role: 'maker',
  access: 'edit',
}));
const nothing = { artists: [], styles: [], packs: [], subpacks: [] };
const knight = {
  id: 'knight',
  title: 'Knight',
  kind: 'sprite',
  pack: { id: 'characters', title: 'Characters' },
  license: 'In-game',
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: '/api/catalog/assets/knight/media/tile' },
  usedIn: [],
};
const boardPicture = (blob: string, contentType: string) => ({
  path: fileURLToPath(new URL(`../../../docs/design/ux-canvas/_blob/${blob}`, import.meta.url)),
  contentType,
});

async function installApp(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page, undefined, game.title);
  await installMenuData(page);
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [game] } }));
  await page.route('**/api/v1/games/game', (route) => route.fulfill({ json: game }));
  await page.route('**/api/v1/games/game/cover.png', (route) =>
    route.fulfill(boardPicture('a131695640ad1f3d6bef0ab38ad78371', 'image/jpeg')),
  );
  await page.route('**/api/v1/games/game/access', (route) => route.fulfill({ json: { users: people } }));
  /* As on the board, nothing is being built and the game was made here, so Activity has no count and no Source tile. */
  await page.route('**/api/v1/games/game/workers', (route) => route.fulfill({ json: { workers: [] } }));
  await page.route('**/api/v1/games/game/external-source', (route) =>
    route.fulfill({ json: { imported: false }, headers: { 'x-ogm-user-id': 'u1' } }),
  );
  await page.route('**/api/v1/games/game/assets/allowlist', (route) => route.fulfill({ json: { assets: [knight] } }));
  await page.route('**/api/v1/games/game/assets/scope', (route) =>
    route.fulfill({
      json: {
        scope: { version: 1, include: nothing, exclude: nothing },
        artists: [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }],
        styles: [],
        packs: [],
      },
    }),
  );
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({
      json: { trail: [], categories: [], assets: [knight], packs: { characters: 1 }, nextCursor: null },
    }),
  );
  await page.route('**/api/catalog/assets/knight/media/tile', (route) =>
    route.fulfill(boardPicture('0f39ec62dbeca3a9f7e3dc1a6555ae49', 'image/png')),
  );
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Opens the assets from the grid on screen, looks at the scope, and leaves the sheet and the page with Back. */
async function visitAssets(page: Page, shot: (name: string) => Promise<void>) {
  await button(page, 'Assets').click();
  await expect(page.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  await expect(page.locator('.allowlist-screen').getByText(game.title, { exact: true })).toBeVisible();
  await expect(page.getByText('Knight').first()).toBeVisible();
  await shot('assets');
  await button(page, 'Asset scope').click();
  const sheet = page.getByRole('dialog', { name: 'Allowed assets' });
  await expect(sheet).toBeVisible();
  // Sideways and on a computer the sheet's shade lies over Back; a press there closes the sheet too.
  await button(page, 'Back').click({ force: true });
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Allowed assets' })).toBeVisible();
  await button(page, 'Back').click();
}

for (const [width, height] of sizes) {
  test(`the games list cog opens the assets and Back returns to that cog at ${width}x${height}`, async ({
    page,
  }, testInfo) => {
    const shot = (name: string) =>
      artifactShot(page, { path: testInfo.outputPath(`cog-${name}-${width}x${height}.png`), animations: 'disabled' });
    await page.setViewportSize({ width, height });
    await installApp(page);
    await page.goto('/all?spotlight=game');
    await button(page, `${game.title} settings`).click();
    const tiles = page.locator('.mf-tile');
    await expect(tiles).toHaveText(['Activity', 'Versions', 'Forks', 'Access5 people', 'Assets', 'Download']);
    await tiles.last().scrollIntoViewIfNeeded();
    await shot('grid');
    const started: string[] = [];
    page.on('frameattached', (frame) => started.push(frame.name() || 'frame'));
    await visitAssets(page, shot);
    expect(started, 'nobody plays the game from here, so it never starts behind these pages').toEqual([]);
    await expect(page).toHaveURL('/all?spotlight=game');
    await expect(button(page, `${game.title} settings`)).toHaveAttribute('aria-expanded', 'true');
    await expect(button(page, 'Assets')).toBeInViewport();
  });

  test(`the editor's menu opens the assets and Back returns to that menu at ${width}x${height}`, async ({
    page,
  }, testInfo) => {
    const shot = (name: string) =>
      artifactShot(page, { path: testInfo.outputPath(`menu-${name}-${width}x${height}.png`), animations: 'disabled' });
    await page.setViewportSize({ width, height });
    await installApp(page);
    await page.goto('/g/game?mode=edit');
    await expect(button(page, 'Select')).toBeVisible();
    await button(page, 'Menu').click();
    const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
    await expect(menu.locator('.mf-tile')).toHaveText([
      'Activity',
      'Versions',
      'Forks',
      'Access5 people',
      'Assets',
      'Settings',
    ]);
    await button(page, 'Assets').scrollIntoViewIfNeeded();
    await shot('grid');
    /* The editor waits behind both pages with the game it had, so nothing in it is lost or loaded again. */
    const frame = page.locator('.game-frame iframe');
    await frame.evaluate((element) => element.setAttribute('data-before-assets', ''));
    await visitAssets(page, shot);
    await expect(page).toHaveURL('/g/game?mode=edit');
    await expect(frame).toHaveAttribute('data-before-assets', '');
    await expect(button(page, 'Assets')).toBeInViewport();
    await menu.getByRole('button', { name: 'Close menu' }).click();
    await expect(menu).toBeHidden();
    await expect(button(page, 'Select')).toBeVisible();
  });
}

test('a player who may play the game never sees Assets', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
  );
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: [{ ...game, ownerId: 'someone', canEdit: false, canManageAccess: false }] } }),
  );
  await page.goto('/all?spotlight=game');
  await button(page, `${game.title} settings`).click();
  await expect(page.locator('.mf-tile')).toHaveText(['Forks', 'Download']);
});
