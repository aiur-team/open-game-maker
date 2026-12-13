import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

type GameHook = { bridgeState: string };
type FixtureHook = { messages: Array<{ t: string }>; send(type: string, payload: object): void };

// eslint-disable-next-line no-restricted-properties
const bridgePort = process.env.OGM_WEB_BRIDGE_PORT ?? '10001';
const bridgeOrigin = `http://127.0.0.1:${bridgePort}`;

test.use({ serviceWorkers: 'block' });

const viewports = [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

const workers = [
  {
    ticket: '969',
    title: 'Dusk and torch',
    percent: 80,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Warmer torch or cooler dusk?',
  },
  {
    ticket: '41',
    title: 'Forest road',
    percent: 55,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Placing tree clusters from the forests',
  },
  {
    ticket: '22',
    title: 'First half playable',
    percent: 64,
    etaSeconds: null,
    state: 'in-progress',
    last: 'Wiring the boss door',
  },
  { ticket: '16', title: 'UI kit with liquid orbs', percent: null, etaSeconds: null, state: 'human-review' },
];

/** The game's tickets, a review ready with a still, a decision waiting on #969, and Energy readings. */
async function installMenuData(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v1'.length);
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/artifacts/grant') return json({ grant: 'fixture-grant' });
    if (path === '/games' && route.request().method() === 'GET')
      return json({ games: [{ id: 'game', title: 'Goblin Cellar', ownerId: 'u1', live: true }] });
    if (path === '/games/game' && route.request().method() === 'GET')
      return json({
        id: 'game',
        ownerId: 'u1',
        title: 'Goblin Cellar',
        visibility: 'private',
        canEdit: true,
        repoVisibility: 'private',
      });
    if (path === '/games/game/workers') return json({ workers });
    if (path === '/games/game/branches')
      return json({
        branches: [{ id: 'main', name: 'main', status: 'active', version: '3', latestBuildId: 'b_3' }],
      });
    if (path === '/games/game/builds') return json({ builds: [{ id: 'b_3', branchId: 'main', status: 'tested' }] });
    if (path === '/games/game/releases') return json({ releases: [] });
    if (path === '/games/game/variants')
      return json({
        forkedFrom: null,
        forkReleaseId: 'rel_1',
        canOffer: false,
        offers: [
          {
            id: 'offer_1',
            title: 'Chain counter sound',
            from: { id: 'g_night', title: 'Goblin Cellar Night' },
            creatorName: 'Ada',
          },
        ],
        variants: [
          { id: 'g_night', title: 'Goblin Cellar Night', creatorName: 'Ada', published: true },
          { id: 'g_mine', title: 'Goblin Cellar Zen', creatorName: 'Kevin', published: false },
        ],
      });
    if (path === '/games/game/review-rounds')
      return json({
        rounds: [
          {
            id: 'round-16',
            ticket: '16',
            question: 'Liquid orbs, round 4',
            media: [{ kind: 'still', url: `${url.origin}/proto/art/town.png` }],
          },
        ],
      });
    if (path === '/games/game/previews') return json({ previews: [] });
    if (path.startsWith('/me/commands')) return json({ commands: [], question_sessions: [] });
    if (path === '/energy')
      return json({
        level: 'healthy',
        preference: 'balanced',
        windows: [],
        services: [],
        sources: [
          {
            id: 'claude:week',
            label: 'Claude',
            usedPercent: 62,
            resetsAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
            basis: 'reported',
            observedAt: null,
            stale: false,
          },
          {
            id: 'codex:primary',
            label: 'Codex',
            usedPercent: 91,
            resetsAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
            basis: 'reported',
            observedAt: null,
            stale: false,
          },
        ],
      });
    return route.fallback();
  });
}

async function openGame(page: Page, query: string) {
  await page.goto(`/g/game?${query}`);
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 60_000 }).toBe('ready');
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/d/`));
  await frame?.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture.send('load.frame', {}));
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

for (const viewport of viewports) {
  test(`edit menu lists reviews and opens the game tools and Resources in ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each phone viewport itself');
    test.setTimeout(900_000);
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await openGame(page, 'mode=edit&test');

    const menu = page.getByRole('button', { name: 'Menu, 1 needs you', exact: true });
    const badge = menu.locator('.ogm-glass-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('1');
    await menu.click();
    const dialog = page.getByRole('dialog', { name: 'Menu' });
    await expect(dialog).toBeVisible();
    const reviewEntry = dialog.getByRole('button', { name: '1 needs review, open Tasks' });
    await expect(reviewEntry).toBeVisible();
    await expect(dialog.getByRole('link', { name: /^Minerals .*Gas / })).toHaveAttribute('href', '/settings/energy');
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath(`edit-menu-${viewport.name}.png`), timeout: 400_000 });

    await reviewEntry.click();
    const reviews = page.getByRole('dialog', { name: 'Tasks' });
    await expect(reviews).toContainText('Liquid orbs, round 4');
    await reviews.getByRole('button', { name: 'Back' }).click();

    // Ticket 2155: the game's work and versions open in place.
    await dialog.getByRole('button', { name: /^Activity/ }).click();
    await expect(dialog.getByRole('button', { name: /Dusk and torch/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: /^Versions/ }).click();
    // Ticket 2041: Main opens in place and publishes its newest tested build.
    await dialog.getByRole('button', { name: /^Main/ }).click();
    await expect(dialog.getByRole('button', { name: /^Publish/ })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Back' }).click();
    // Ticket 1455: the game's copies and Make my own version open in place too.
    await dialog.getByRole('button', { name: 'More', exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath(`edit-more-${viewport.name}.png`), timeout: 400_000 });
    await dialog.getByRole('button', { name: /^Variants/ }).click();
    await expect(dialog.getByRole('link', { name: /Goblin Cellar Night/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Make my own version' })).toBeEnabled();
    // Ticket 2340: a change offered back by a copy's maker waits under Offered back.
    await expect(dialog.getByRole('button', { name: 'Review Chain counter sound' })).toBeEnabled();
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath(`edit-variants-${viewport.name}.png`), timeout: 400_000 });
    await dialog.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: 'Close menu' }).click();
    await expect(dialog).toBeHidden();
  });

  test(`play menu offers resume, sound and bug reporting in ${viewport.name}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each phone viewport itself');
    test.setTimeout(900_000);
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await openGame(page, 'test');

    await page.getByRole('button', { name: 'Menu' }).click();
    const dialog = page.getByRole('dialog', { name: /^(Paused|Game menu|File a bug)$/ });
    await expect(dialog.getByRole('button', { name: 'Resume' })).toBeInViewport();
    await dialog.getByRole('button', { name: 'Sound', exact: true }).click();
    await expect(dialog.getByRole('button', { name: /^(Mute|Unmute)$/ })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`play-menu-${viewport.name}.png`), timeout: 400_000 });

    await dialog.getByRole('button', { name: 'Report a bug' }).click();
    const bug = dialog;
    await expect(bug.getByRole('textbox', { name: 'Describe the issue' })).toBeVisible();
    await expect(bug).toContainText('game.log');
    await bug.getByRole('textbox', { name: 'Describe the issue' }).fill('The goblin froze right after the gate opened');
    await page.screenshot({ path: testInfo.outputPath(`play-bug-${viewport.name}.png`), timeout: 400_000 });
  });
}
