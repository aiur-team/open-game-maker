import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { openShell } from './support/editor-shell';
import { installMenuData, reviewGameId } from './support/game-menu-data';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { sheetTests } from './support/sheet-table';
import { bridgeState } from './support/visibility';

/* The editor's part of the table of every sheet (#4961): its menu, and the panels around the game. */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own size');

/** The menu over the sample game's editor, then the named pages of it one after the other. */
async function openEditMenu(page: Page, name: string, ...path: (string | RegExp)[]) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page, undefined, 'Goblin Cellar', reviewGameId);
  await installMenuData(page, reviewGameId);
  await installFrameAssetApi(page);
  await page.goto(`/g/${reviewGameId}?mode=edit&test`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  for (const button of path) await page.getByRole('dialog').getByRole('button', { name: button }).click();
  return page.getByRole('dialog', { name, exact: true });
}

const savedLayout = { id: 'wall', label: 'Wall', body: [], createdBy: 'kit', updatedAt: '2026-12-30T00:00:00.000Z' };

/** The panel beside or under the game, after the named category and chips. */
async function openPanel(page: Page, game: Parameters<typeof openShell>[1], category: string, ...chips: string[]) {
  await openShell(page, game);
  /* After the shell's own answers, or they come first. Without it Load layout goes on and off with every retry. */
  await page.route('**/api/v1/games/*/editor/saved/*', (route) =>
    route.fulfill({ json: { saved: route.request().url().endsWith('/fight') ? [savedLayout] : [] } }),
  );
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: category }).click();
  const panel = page.getByRole('region', { name: 'Catalogue' });
  for (const chip of chips)
    await panel.getByRole('group', { name: 'Subcategories' }).getByRole('button', { name: chip }).click();
  return panel;
}

for (const { title, todo, run } of sheetTests([
  { name: 'Editor menu', open: (page) => openEditMenu(page, 'Menu') },
  { name: 'Editor menu, Activity', open: (page) => openEditMenu(page, 'Menu', /^Activity/) },
  { name: 'Editor menu, Versions', open: (page) => openEditMenu(page, 'Menu', /^Versions/) },
  {
    name: 'Editor menu, Forks',
    open: async (page) => {
      const forks = await openEditMenu(page, 'Forks', /^Forks/);
      /* The list may come after the sheet. */
      await forks.getByRole('button', { name: 'Fork this game' }).waitFor();
      return forks;
    },
  },
  { name: 'Editor menu, Fork details', open: (page) => openEditMenu(page, 'Fork details', /^Forks/, /Cellar Night/) },
  { name: 'Editor menu, More', open: (page) => openEditMenu(page, 'Menu', 'More') },
  { name: 'Editor, Monsters', docked: true, open: (page) => openPanel(page, 'Goblin Cellar', 'Arena', 'Monsters') },
  {
    name: 'Editor, Settings',
    docked: true,
    open: async (page) => {
      const panel = await openPanel(page, 'Goblin Cellar', 'Arena', 'Settings');
      await expect(panel.getByRole('button', { name: 'Load layout' })).toBeEnabled();
      return panel;
    },
    known: [{ ticket: '#4993', fault: /^d-pad never reaches button "Search assets"$/, sizes: ['phone sideways'] }],
  },
  {
    name: 'Editor, saved layouts',
    docked: true,
    open: async (page) => {
      const panel = await openPanel(page, 'Goblin Cellar', 'Arena', 'Settings');
      await panel.getByRole('button', { name: 'Load layout' }).click();
      await expect(panel.getByRole('button', { name: 'Delete Wall' })).toBeVisible();
      return panel;
    },
  },
  { name: 'Editor, Scenes', docked: true, open: (page) => openPanel(page, 'Goblin Cellar', 'Map') },
  {
    name: 'Editor, Music',
    docked: true,
    open: (page) => openPanel(page, 'Goblin Cellar', 'Sound', 'Music'),
    known: [{ ticket: '#4970', fault: /^d-pad never reaches /, sizes: ['phone'] }],
  },
  { name: 'Editor, Lighting', docked: true, open: (page) => openPanel(page, 'Dusk Helm', 'Visuals', 'Lighting') },
  {
    name: 'Editor, Tools',
    docked: true,
    open: async (page) => {
      await openPanel(page, 'Goblin Cellar', 'Arena');
      return page.getByRole('navigation', { name: 'Tools' });
    },
  },
  {
    name: 'Allowed assets',
    open: async (page) => {
      await installAuthRoutes(page, { signedIn: true });
      await installGameApi(page);
      const none = { artists: [], styles: [], packs: [], subpacks: [] };
      const artists = [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }];
      await page.route('**/api/v1/games/game/assets/scope', (route) =>
        route.fulfill({
          json: { scope: { version: 1, include: none, exclude: none }, artists, styles: [], packs: [] },
        }),
      );
      await page.goto('/g/game/assets/scope?test', { waitUntil: 'domcontentloaded' });
      return page.getByRole('dialog', { name: 'Allowed assets' });
    },
  },
  { name: "Editor, a placed thing's properties", todo: 'needs a running SDK arena, as in editor-tools.spec.ts' },
  { name: 'Editor, Add assets', todo: 'the sample game has no catalogue rows, as in editor-asset-review.spec.ts' },
  { name: 'Editor, Out of Minerals', todo: 'opens only after a refused request, as in limit-reached.spec.ts' },
  { name: 'Editor, Publish and merge steps', todo: 'needs the version fixtures of versioning-routes.ts' },
]))
  (todo ? test.fixme : test)(title, ({ page }) => run(page));
