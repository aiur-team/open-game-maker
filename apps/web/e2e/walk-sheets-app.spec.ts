import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { energyView } from './fixtures/energy';
import { mockGamesRoutes } from './fixtures/games-routes';
import { catalogue, installCatalogue } from './support/catalogue-page';
import { reviewGameId } from './support/game-menu-data';
import { sheetTests } from './support/sheet-table';
import { installReviewTaskFixtures } from './support/task-fixtures';
import { installPad, pressPad } from './support/test-pad';
import { openVersions } from './support/versions-window';

/* The part of the table of every sheet (#4961) that opens from the games list, the catalogue and Settings. */
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own size');

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name, exact: true });
const { games } = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: object[];
};

/** The games list of a maker or a player, with whatever a sheet over it asks for. */
async function installList(page: Page, capability: 'creator' | 'player') {
  await page.route('**/api/v1/**', (route) => route.fulfill({ status: 404, json: { error: 'not_found' } }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const maker = capability === 'creator';
  const answers = {
    me: { user: { id: 'u1', email: 'kim@example.com' }, platformRole: 'none', capability, name: 'Kim' },
    games: { games: games.map((game) => ({ ...game, canManageAccess: maker, canEdit: maker, canPlay: true })) },
    energy: energyView,
    'jobs?gameId=*': { jobs: [] },
    'me/devices': { devices: [] },
    'me/agents': { agents: [] },
    'games/*/access': { users: [] },
  };
  for (const [path, json] of Object.entries(answers))
    await page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json }));
}

async function openAppMenu(page: Page, capability: 'creator' | 'player') {
  await installList(page, capability);
  if (capability === 'creator') await installReviewTaskFixtures(page, reviewGameId);
  await page.goto('/all?test');
  // The page puts the focus on its own first control once the games are there.
  await expect(page.locator('.games-screen :focus')).toHaveCount(1);
  await button(page, 'Menu').click();
  return dialog(page, 'Menu');
}

async function openSettings(page: Page, path = '/settings/account') {
  await installList(page, 'creator');
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page.locator('.settings-screen');
}

async function openSettingsMenu(page: Page) {
  await openSettings(page);
  await button(page, 'Menu').click();
  return dialog(page, 'Menu');
}

async function openVersionsWindow(page: Page, who: 'maker' | 'player') {
  await (await openVersions(page, who)).click();
  return dialog(page, 'Versions');
}

/** A step of the Versions window, or the question above it, from a row's action. */
async function openVersionsStep(page: Page, row: RegExp, action: RegExp) {
  const window_ = await openVersionsWindow(page, 'maker');
  const fold = window_.getByRole('button', { name: row });
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  await window_.getByRole('button', { name: action }).click();
  return window_;
}

/** Such a step once its own button of that name is on: it waits for the server's preview. */
async function openVersionsAnswer(page: Page, row: RegExp, action: RegExp) {
  const window_ = await openVersionsStep(page, row, action);
  await expect(window_.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await expect(window_.getByRole('button', { name: action })).toBeEnabled();
  return window_;
}

for (const { title, todo, run } of sheetTests([
  {
    name: "Player's menu",
    open: (page) => openAppMenu(page, 'player'),
  },
  {
    name: "Maker's menu",
    open: (page) => openAppMenu(page, 'creator'),
  },
  {
    name: "Maker's menu, Report a bug",
    open: async (page) => {
      const menu = await openAppMenu(page, 'creator');
      await menu.getByRole('button', { name: 'Report a bug' }).click();
      await expect(menu.getByRole('textbox')).toBeVisible();
      return menu;
    },
  },
  { name: 'Menu in Settings', open: (page) => openSettingsMenu(page) },
  {
    name: 'Menu in Settings, More',
    open: async (page) => {
      const menu = await openSettingsMenu(page);
      await menu.getByRole('button', { name: 'More' }).click();
      return menu;
    },
  },
  {
    name: 'Requests',
    open: async (page) => {
      await (await openAppMenu(page, 'creator')).getByRole('button', { name: /^Requests/ }).click();
      return dialog(page, 'Tasks');
    },
  },
  { name: 'Settings, Account', docked: true, open: (page) => openSettings(page) },
  { name: 'Settings, Agents', docked: true, open: (page) => openSettings(page, '/settings/agents') },
  { name: 'Settings, Display', docked: true, open: (page) => openSettings(page, '/settings/display') },
  { name: 'Settings, Budget', docked: true, open: (page) => openSettings(page, '/settings/budget') },
  {
    name: 'Settings, Connect an agent',
    open: async (page) => {
      await openSettings(page, '/settings/agents');
      await button(page, 'Connect an agent').click();
      return dialog(page, 'Connect an agent');
    },
  },
  {
    name: 'Catalogue, Filter',
    sizes: ['phone'],
    open: async (page) => {
      await installCatalogue(page);
      await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
      await button(page, 'Filter').click();
      const sheet = dialog(page, 'Filter');
      await expect(sheet.getByRole('checkbox')).toHaveCount(4);
      return sheet;
    },
  },
  {
    name: 'Catalogue, filters beside the assets',
    sizes: ['phone sideways', 'desktop'],
    docked: true,
    open: async (page) => {
      await installCatalogue(page);
      await page.goto(catalogue, { waitUntil: 'domcontentloaded' });
      return page.getByRole('complementary', { name: 'Asset filters' });
    },
  },
  { name: 'Versions, a maker', open: (page) => openVersionsWindow(page, 'maker') },
  { name: 'Versions, a player', open: (page) => openVersionsWindow(page, 'player') },
  { name: 'Versions, Publish', open: (page) => openVersionsAnswer(page, /^Main/, /^Publish/) },
  { name: 'Versions, Roll back', open: (page) => openVersionsAnswer(page, /^v1\.0\.0/, /^Roll back/) },
  {
    name: 'Versions, New version',
    open: async (page) => {
      await openVersionsStep(page, /^Main/, /^New version/);
      return dialog(page, /New version/);
    },
  },
  {
    name: 'Access',
    open: async (page) => {
      await openVersions(page, 'maker');
      await page.locator('[data-menu-tool="access"]').click();
      return dialog(page, 'Access');
    },
  },
  {
    name: 'Play on a handheld',
    open: async (page) => {
      await installList(page, 'player');
      await page.goto('/all?test&spotlight=g_1');
      await button(page, 'Midnight Crumbs settings').click();
      await button(page, /^Download/).click();
      return dialog(page, 'Play on a handheld');
    },
  },
  {
    name: "A controller's keyboard",
    open: async (page) => {
      await installAuthRoutes(page);
      await page.goto('/signin?next=%2Fall');
      await page.getByRole('textbox', { name: 'Email' }).focus();
      await pressPad(page, 0);
      return dialog(page, 'Keyboard');
    },
  },
  { name: 'Review of a request', todo: 'the sample tasks have no finished pictures, as in review-parity.spec.ts' },
  { name: "A task's chat, and the menu over it", todo: 'needs a chat with messages, as in ticket-detail.spec.ts' },
  { name: 'Executor chat and questions', todo: 'needs a thread with the Executor, as in executor-thread.spec.ts' },
  { name: 'Live voice', todo: 'needs a voice session, as in voice-live.spec.ts' },
  { name: 'Asset picture, review and selection', todo: 'needs saved ratings, as in asset-browser-bulk.spec.ts' },
  { name: 'Trailer in full screen', todo: 'the sample games have no trailer, as in game-trailer-fullscreen.spec.ts' },
  { name: 'New Game, leave and last game', todo: 'needs a game half made, as in new.spec.ts' },
  { name: "Settings, a device's actions and removal", todo: 'the sample account has no paired device' },
  { name: 'Screenshot in full screen', todo: 'the sample games have no screenshots' },
  { name: 'Activity, Completed', todo: 'the sample tasks have no finished build' },
  { name: 'Remove or restore a game', todo: 'needs a maintainer and a game to act on' },
  { name: 'People, game invites, budgets and costs', todo: 'needs an admin and their data, as in admin.spec.ts' },
]))
  (todo ? test.fixme : test)(title, ({ page }) => run(page));

/* The Settings tabs, Budget among them, have no chat bar (chat-bar.spec.ts); an admin's tools do. */
test("a controller reaches the chat bar's last button while a tool's row lies under the bar", async ({ page }) => {
  await installPad(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await installList(page, 'creator');
  const mail = Array.from({ length: 30 }, (_, index) => ({
    id: `m_${index}`,
    to: 'casey@example.com',
    subject: `Invitation ${index}`,
    text: 'Hello',
    createdAt: '2026-11-01T08:00:00.000Z',
    openedAt: null,
  }));
  const answers = {
    me: { user: { id: 'u1', email: 'kim@example.com' }, platformRole: 'admin', capability: 'creator' },
    'admin/mail*': { mail },
    'me/executor/thread': { conversation_id: 'conv', can_send: true },
  };
  for (const [path, json] of Object.entries(answers))
    await page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json }));
  await page.goto('/settings/tools/mail');
  await expect(button(page, /^Invitation 29/)).toBeAttached();
  const bar = page.locator('.executor-chat-bar').getByRole('button');
  await bar.first().focus();
  for (const index of [1, 2]) {
    await pressPad(page, 15);
    await expect(bar.nth(index)).toBeFocused();
  }
});
