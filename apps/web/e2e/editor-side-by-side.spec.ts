import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { openShell } from './support/editor-shell';

/* #3927: from 1200px the chat and the catalogue panel are open side by side, with the game between them. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

const box = async (locator: Locator) => (await locator.boundingBox())!;

async function parts(page: Page) {
  const chat = page.locator('#edit-chat');
  return {
    chat,
    field: chat.locator('aiur-composer textarea'),
    panel: page.getByRole('region', { name: 'Catalogue' }),
    strip: page.getByRole('navigation', { name: 'Subcategories' }),
    game: page.locator('.game-stage'),
    tools: page.getByRole('navigation', { name: 'Tools' }),
  };
}

/** Whether a press on the element's middle reaches it. */
const reachable = (locator: Locator) =>
  locator.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

/** The tools, the game, the panel (or its strip) and the chat stand in a row, none over another. */
async function expectInARow(page: Page, width: number, nav: 'panel' | 'strip' = 'panel') {
  const found = await parts(page);
  await expect(found[nav]).toBeVisible();
  const [game, catalogue, chat, tools] = await Promise.all([found.game, found[nav], found.chat, found.tools].map(box));
  expect(chat!.width).toBe(420);
  expect(chat!.x + chat!.width).toBeLessThanOrEqual(width);
  expect(catalogue!.x + catalogue!.width, 'the panel ends before the chat').toBeLessThanOrEqual(chat!.x);
  expect(game!.x + game!.width, 'the game ends before the panel').toBeLessThanOrEqual(catalogue!.x);
  expect(game!.width - (tools!.x + tools!.width), 'game clear of the tools').toBeGreaterThanOrEqual(350);
  return { game: game!, catalogue: catalogue!, chat: chat! };
}

for (const [width, height, panelWidth] of [
  [1200, 800, 300],
  [1280, 800, 300],
  [1440, 900, 400],
] as const)
  test(`the chat and the catalogue are both open at ${width}x${height}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await openShell(page, 'Goblin Cellar');
    const { field, panel, chat, game } = await parts(page);
    const whole = await box(game);
    await field.click();
    await expect(chat.getByRole('button', { name: 'Minimise' })).toBeVisible();
    const { catalogue } = await expectInARow(page, width);
    expect(catalogue.width).toBe(panelWidth);
    const card = panel.getByRole('button', { name: 'Goblin Scout' });
    await expect.poll(() => reachable(card)).toBe(true);
    await info.attach(`both-${width}x${height}`, { body: await page.screenshot(), contentType: 'image/png' });

    /* The folded panel keeps its place beside the chat, and the game takes the room. */
    await panel.getByRole('button', { name: 'Collapse the panel' }).click();
    await expectInARow(page, width, 'strip');
    await page.getByRole('button', { name: 'Show the panel' }).click();
    await expectInARow(page, width);

    await chat.getByRole('button', { name: 'Minimise' }).click();
    await expect.poll(() => box(game)).toEqual(whole);
  });

test('an asset goes into the message from the open catalogue', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openShell(page, 'Goblin Cellar');
  const { field, panel, chat } = await parts(page);
  await field.click();
  await panel.getByRole('button', { name: 'Goblin Scout' }).click();
  await panel.getByRole('button', { name: 'Attach to the chat' }).click();
  await expect(chat.locator('aiur-composer').getByText('Goblin Scout')).toBeVisible();
  await expectInARow(page, 1280);
});

test('every chip shows whole in the 300px panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openShell(page, 'Goblin Cellar');
  const { field, panel } = await parts(page);
  await field.click();
  await expect(panel).toBeVisible();
  const row = panel.getByRole('group', { name: 'Subcategories' }).locator('.ab-facets');
  const fit = await row.evaluate((node) => ({
    chips: node.children.length,
    wide: node.scrollWidth - node.clientWidth,
  }));
  expect(fit.chips).toBeGreaterThan(2);
  expect(fit.wide, 'no chip runs out of the row').toBeLessThanOrEqual(0);
});

test('one pixel below 1200 the chat still takes the panel’s place', async ({ page }) => {
  await page.setViewportSize({ width: 1199, height: 800 });
  await openShell(page, 'Goblin Cellar');
  const { field, panel, chat, game } = await parts(page);
  const whole = await box(game);
  const before = await box(panel);
  await field.click();
  await expect(chat.getByRole('button', { name: 'Minimise' })).toBeVisible();
  await expect(panel).toBeHidden();
  expect(await box(game)).toEqual(whole);
  expect((await box(chat)).x + 420).toBeGreaterThanOrEqual(before.x + before.width);
  /* The same page one pixel wider has both, so the line is at 1200. */
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(panel).toBeVisible();
});

test('a game with a fixed, wide shape stands between the tools and the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openShell(page, 'Goblin Cellar', {
    manifest: { presentation: { orientation: 'landscape', fit: 'fixed', minLogical: { w: 640, h: 360 } } },
  });
  const { field, panel, game, tools } = await parts(page);
  await field.click();
  await expect(panel).toBeVisible();
  const [stage, catalogue, rail] = await Promise.all([game, panel, tools].map(box));
  expect(stage!.x, 'clear of the tools').toBeGreaterThanOrEqual(rail!.x + rail!.width);
  expect(stage!.x + stage!.width, 'ends before the panel').toBeLessThanOrEqual(catalogue!.x);
  expect(stage!.width / stage!.height).toBeCloseTo(16 / 9, 1);
});

test('a task\u2019s own chat stands beside the catalogue too', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openShell(page, 'Goblin Cellar', { routes: () => task(page) });
  const { field, chat } = await parts(page);
  await field.click();
  await expect(chat.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await expectInARow(page, 1280);
});

/** A job with a ticket, whose chat has the task\u2019s header. */
async function task(page: Page) {
  const title = 'Restyle the goblin review title';
  const plan = { title, summary: '', scope: { included: [], excluded: [] }, tickets: [] };
  const job = { id: 'j_1', gameId: 'game', branchId: 'main', creatorId: 'u1', state: 'running', plan };
  const json = (body: object) => (route: Route) => route.fulfill({ json: body });
  await page.route(
    '**/api/v1/jobs?gameId=*',
    json({ jobs: [{ ...job, aiurIssueNumber: 57, updatedAt: '2026-11-01T09:01:00Z' }] }),
  );
  await page.route('**/api/v1/games/game/tickets/57/workflow*', json({ workflow: null }));
  await page.route(
    '**/api/v1/games/game/tickets/57/detail*',
    json({ title, status: 'working', media: [], timeline: [] }),
  );
  await page.route('**/api/v1/games/game/tickets/57/conversation*', json({ messages: [] }));
  await page.route('**/api/v1/jobs/j_1/chat*', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: '' }),
  );
}
