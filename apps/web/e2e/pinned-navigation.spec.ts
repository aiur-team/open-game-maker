import { expect, test, type Locator } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installVersioningRoutes } from './fixtures/versioning-routes';
import { installGameApi } from './support/mock-game-api';
import { taskCommandId, taskItem } from './support/task-fixtures';
import { bridgeState } from './support/visibility';
import { installExecutorAuth } from './support/executor-thread-routes';

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
});

test('games scroll below a translucent edge that never captures taps, even after returning to the app', async ({
  page,
}) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.goto('/all?test&games=8');
  await expect(page.locator('.game-tile')).toHaveCount(8);
  await page.evaluate(() => window.scrollTo(0, 280));
  const edge = page.locator('.studio-scroll-edge');
  await expect(edge).toBeVisible();
  expect(await edge.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
  const treatment = await edge.evaluate((el) => {
    const layer = getComputedStyle(el, '::before');
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = layer.backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return {
      alpha: context.getImageData(0, 0, 1, 1).data[3],
      blur: layer.backdropFilter,
      pointerEvents: layer.pointerEvents,
    };
  });
  expect(treatment.pointerEvents).toBe('none');
  expect(treatment.blur).toContain('blur(');
  expect(treatment.alpha).toBeLessThan(128);
  expect(await page.locator('.games-screen').evaluate((el) => getComputedStyle(el, '::before').content)).toBe('none');
  expect(await page.evaluate(() => Boolean(document.elementFromPoint(200, 30)?.closest('.game-tile')))).toBe(true);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const screen of ['settings', 'activity'] as const) {
  test(`${screen} keeps its navigation in place while content scrolls underneath`, async ({ page }) => {
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    if (screen === 'activity') {
      await page.route('**/api/v1/games/*/tickets/completed', (route) => route.fulfill({ json: { tickets: [] } }));
      await page.route('**/api/v1/games/*/tickets/*/detail?activity=1', (route) =>
        route.fulfill({ json: { media: [] } }),
      );
      await page.route('**/api/v1/games/*/review-rounds?*', (route) => route.fulfill({ json: { rounds: [] } }));
      await page.route('**/api/v1/games/g_1/workers?activity=1', (route) =>
        route.fulfill({
          json: {
            workers: Array.from({ length: 15 }, (_, index) => ({
              ticket: String(index + 1),
              title: `Forest task ${index + 1}`,
              state: 'in-progress',
              percent: 50,
            })),
          },
        }),
      );
    }
    /* Settings fits a tall viewport since Sign-in moved to Account; a short one keeps it scrolling. */
    if (screen === 'settings') await page.setViewportSize({ width: page.viewportSize()!.width, height: 480 });
    await page.goto(screen === 'settings' ? '/settings' : '/all/activity?game=g_1');
    await page.evaluate(() => document.documentElement.style.setProperty('--safe-t', '44px'));
    const header = page.locator(screen === 'settings' ? '.studio-page-header' : '.activity-header');
    await expect(header).toBeVisible();
    await expect(header).toHaveClass(/ogm-pinned-nav/);
    if (screen === 'activity') await expect(page.getByText('Forest task 1', { exact: true })).toBeVisible();
    const initial = await header.boundingBox();
    await page.evaluate(() => window.scrollTo(0, 280));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    const after = await header.boundingBox();
    expect(after!.y).toBeLessThanOrEqual(initial!.y + 1);
    expect(after!.y + after!.height).toBeGreaterThan(40);
    const back = header.getByRole('button', { name: 'Back' });
    await expect(back).toBeVisible();
    expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(44);
    await expectClearNav(header);
  });
}

test('versions keeps a clear floating header while rows pass below it', async ({ page }) => {
  await installVersioningRoutes(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game/versions?v=main');
  await expect(page.getByRole('article', { name: /version$/ })).toHaveCount(3);
  const header = page.locator('.versioning-head');
  await expect(header).toHaveClass(/ogm-pinned-nav/);
  await page.locator('.versioning-screen').evaluate((el) => (el.scrollTop = 300));
  expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await expectClearNav(header);
  await expect(header.getByRole('heading', { name: 'Versions' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Back' })).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('catalogue results scroll under the search and navigation controls', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({
      json: {
        trail: [],
        packs: {},
        assets: [],
        nextCursor: null,
        categories: Array.from({ length: 24 }, (_, index) => ({
          id: `set-${index}`,
          label: `Set ${index}`,
          count: 1,
          packs: 1,
          samples: [],
        })),
      },
    }),
  );
  await page.goto('/all/catalogue');
  await expect(page.getByRole('button', { name: 'Set 0, 1 assets' })).toBeVisible();
  const header = page.locator('.catalogue-header');
  const before = await header.boundingBox();
  await page.locator('.catalogue-screen').evaluate((el) => (el.scrollTop = 280));
  expect((await header.boundingBox())!.y).toBeCloseTo(before!.y, 0);
  await expect(page.getByRole('navigation', { name: 'Breadcrumbs' })).toBeInViewport();
  await page.getByRole('button', { name: 'Set 9, 1 assets' }).click();
  await expect.poll(() => page.locator('.catalogue-screen').evaluate((el) => el.scrollTop)).toBe(0);
  await expectClearNav(header);
  await expect(page.getByRole('textbox', { name: 'Search the catalogue' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search the catalogue' }).fill('forest');
});

test('the catalogue selection stays reachable while browsing a long list', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({
      json: {
        trail: [{ id: 'visual', label: 'Visual' }],
        categories: [],
        packs: {},
        nextCursor: null,
        assets: Array.from({ length: 24 }, (_, index) => ({
          id: `asset-${index}`,
          title: `Asset ${index}`,
          kind: 'sprite',
          pack: { id: 'forest', title: 'Forest' },
          license: 'CC0',
          rights: { uses: ['in-game'], attribution: null },
          usedIn: [],
          previews: {},
        })),
      },
    }),
  );
  await page.goto('/all/catalogue?browse=visual');
  await page.getByRole('button', { name: 'Asset 0', exact: true }).click();
  await expectClearNav(page.locator('.catalogue-header'));
  const selection = page.getByRole('group', { name: 'Asset selection' });
  await expect(selection).toBeInViewport();
  await page.locator('.catalogue-screen').evaluate((el) => (el.scrollTop = 400));
  await expect(selection).toBeInViewport();
  await selection.getByRole('button', { name: 'Clear the selection' }).click();
  await expect(selection).toHaveCount(0);
});

test('desktop catalogue filters stay reachable while results scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/catalog/style-families', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/catalog/packs', (route) => route.fulfill({ json: { packs: [] } }));
  await page.route('**/api/catalog/browser', (route) =>
    route.fulfill({
      json: {
        trail: [
          { id: 'visual', label: 'Visual' },
          { id: 'pixel', label: 'Pixel' },
        ],
        categories: [],
        packs: { forest: 24 },
        nextCursor: null,
        assets: Array.from({ length: 24 }, (_, index) => ({
          id: `asset-${index}`,
          title: `Asset ${index}`,
          kind: 'sprite',
          pack: { id: 'forest', title: 'Forest' },
          license: 'CC0',
          rights: { uses: ['in-game'], attribution: null },
          usedIn: [],
          previews: {},
        })),
      },
    }),
  );
  await page.goto('/all/catalogue?browse=visual&browse=pixel');
  const filter = page.getByRole('complementary', { name: 'Asset filters' }).getByRole('button', { name: 'Isometric' });
  await expect(filter).toBeVisible();
  const screen = page.locator('.catalogue-screen');
  await screen.evaluate((el) => (el.scrollTop = 400));
  await expect.poll(() => screen.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await expect(filter).toBeInViewport();
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
});

test('catalogue detail controls remain below the phone safe area after scrolling', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/catalog/assets/**', (route) =>
    route.fulfill({
      json: {
        id: 'forest:one',
        title: 'Forest trees',
        kind: 'sprite',
        pack: { id: 'forest', title: 'Forest' },
        license: 'CC0',
        rights: { uses: ['in-game'], attribution: null },
        usedIn: [],
        previews: {},
      },
    }),
  );
  await page.goto('/all/catalogue/asset/forest%3Aone');
  const header = page.locator('.ogm-catalogue-detail-header');
  await expect(header.getByRole('heading', { name: 'Forest trees' })).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-t', '44px');
    (document.querySelector('.ogm-catalogue-detail-content') as HTMLElement).style.minHeight = '2000px';
    window.scrollTo(0, 280);
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await expectClearNav(header);
  expect((await header.getByRole('button', { name: 'Back' }).boundingBox())!.y).toBeGreaterThanOrEqual(44);
});

test('game menu sheets use the clear pinned navigation', async ({ page }) => {
  await installGameApi(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const header = page.locator('.mf-head').first();
  await expect(header).toHaveClass(/ogm-pinned-nav/);
  await expectClearNav(header);
  await page.getByRole('button', { name: 'Versions', exact: true }).first().click();
  await expect(page.locator('.mf-head').getByText('Versions')).toBeVisible();
});

test('tasks keep their back control and title over a scrolling list', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const commands = Array.from({ length: 12 }, (_, index) => ({
    game_id: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
    game_title: 'Midnight Crumbs',
    job_id: null,
    ticket: String(400 + index),
    title: `Task ${index}`,
    command_id: taskCommandId(index + 1),
    decision_id: taskCommandId(index + 1),
    version: 1,
    question: `Which direction for task ${index}?`,
    options: [
      { id: 'a', label: 'Bright' },
      { id: 'b', label: 'Soft' },
    ],
    recommend: 'a',
    blocking: false,
    opened_at: '2026-11-08T10:00:00.000Z',
  }));
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands, question_sessions: [] } }));
  await page.route('**/api/v1/me/tasks', (route) =>
    route.fulfill({ json: { tasks: commands.map(taskItem), incomplete: false } }),
  );
  await page.goto('/all?test');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /Tasks,/ }).click();
  const tasks = page.getByRole('dialog', { name: 'Tasks' });
  await expect(tasks.getByText('Which direction for task 0?')).toBeVisible();
  const header = tasks.locator('header');
  await tasks.evaluate((el) => (el.scrollTop = 280));
  await expect(header.getByRole('heading', { name: 'Tasks' })).toBeVisible();
  await expectClearNav(header);
  await header.getByRole('button', { name: 'Back to menu' }).click();
  await expect(tasks).toHaveCount(0);
});

test('the executor chat header stays above scrolling messages and keeps Minimise usable', async ({ page }) => {
  await installExecutorAuth(page);
  await mockGamesRoutes(page);
  const messages = Array.from({ length: 18 }, (_, index) => ({
    id: `pos_${index + 1}`,
    pos: index + 1,
    role: index % 2 ? 'executor' : 'operator',
    text: `Conversation message ${index}`,
    attachments: [],
    created_at: '2026-12-14T10:00:00Z',
  }));
  await page.route('**/api/v1/me/executor/thread', (route) =>
    route.fulfill({ json: { conversation_id: 'conv', can_send: true } }),
  );
  await page.route('**/api/v1/me/executor/thread/messages?**', (route) =>
    route.fulfill({ json: { messages, next_after: messages.length, queued: [] } }),
  );
  await page.goto('/all?test');
  await page.getByRole('button', { name: 'Open the Executor chat' }).first().click();
  const dialog = page.locator('.executor-thread');
  const header = dialog.locator('.chat-head');
  await expect(dialog.getByText('Conversation message 17')).toBeVisible();
  const log = dialog.locator('.build-chat-messages');
  const initialHeader = await header.boundingBox();
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await log.evaluate((el) => (el.scrollTop = 100));
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(100);
  expect(await header.boundingBox()).toEqual(initialHeader);
  await expectClearNav(header);
  const title = header.locator('h2');
  await expect(title).toHaveText('Executor');
  await title.evaluate((el) => {
    el.textContent = 'A very long game title '.repeat(8);
  });
  await expect(title).toHaveCSS('text-overflow', 'ellipsis');
  expect((await title.boundingBox())!.height).toBeLessThan(62);
  await dialog.getByRole('button', { name: 'Minimise', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('the editor preview reaches behind its controls without blurring them', async ({ page }) => {
  await installGameApi(page);
  await installAuthRoutes(page, { signedIn: true });
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.game-stage');
  const mode = page.getByRole('group', { name: 'Mode', exact: true });
  await expect(stage).toBeVisible();
  await expect(mode).toBeVisible();
  expect((await stage.boundingBox())!.y).toBeLessThanOrEqual(1);
  await expectClearNav(page.locator('.editor-scroll-edge'));
  for (const name of ['Play', 'Edit']) {
    expect(
      await mode.getByRole('button', { name, exact: true }).evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    ).toBe(true);
  }
  await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
  const replay = page.getByRole('button', { name: 'Replay', exact: true });
  await expect(replay).toBeVisible();
  const [modeBox, replayBox] = [(await mode.boundingBox())!, (await replay.boundingBox())!];
  expect(replayBox.y).toBeGreaterThanOrEqual(modeBox.y + modeBox.height);

  const play = mode.getByRole('button', { name: 'Play', exact: true });
  const edit = mode.getByRole('button', { name: 'Edit', exact: true });
  // The editor opens with Edit pressed, as on board EditorUiLibrary.dc.html (#3329).
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
});

async function expectClearNav(nav: Locator) {
  const result = await nav.evaluate((el) => {
    const edge = getComputedStyle(el, '::before');
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = edge.backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return {
      base: getComputedStyle(el).backgroundColor,
      image: getComputedStyle(el).backgroundImage,
      navPointer: getComputedStyle(el).pointerEvents,
      alpha: context.getImageData(0, 0, 1, 1).data[3],
      pointer: edge.pointerEvents,
    };
  });
  expect(result.base).toBe('rgba(0, 0, 0, 0)');
  expect(result.image).toBe('none');
  expect(result.navPointer).toBe('none');
  expect(result.alpha).toBeLessThan(128);
  expect(result.pointer).toBe('none');
}
