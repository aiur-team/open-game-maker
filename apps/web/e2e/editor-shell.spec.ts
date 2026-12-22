import { expect, test, type Page } from '@playwright/test';

import { gamesResources } from './fixtures/energy';
import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

// Editor v2's frame (#3013) over a running game, at the three sizes of its boards.
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const desktop = { width: 1440, height: 900 };

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

for (const size of [portrait, landscape, desktop]) {
  test(`at most three navs, clear of the chat and the menu at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openShell(page, 'Goblin Cellar');
    expect(await page.locator('.game-stage').boundingBox()).toEqual({ x: 0, y: 0, ...size });
    const tiles = page.getByRole('navigation', { name: 'Categories' }).locator('.ctile');
    await expect
      .poll(() =>
        tiles.locator('img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth > 0)),
      )
      .toEqual([true, true]);
    for (const tile of await tiles.all()) {
      await tile.click();
      await expectClear(page, size);
    }
    await tiles.first().click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Snap' })).toBeVisible();
    await expectClear(page, size);
    await tiles.first().click();
    await fold(page);
    await expectClear(page, size);
  });
}

test('the most categories and chips a game can have stay clear of each other on small screens', async ({ page }) => {
  const controls = Array.from({ length: 20 }, (_, index) => ({
    ...{ id: `fixture.c${index}`, label: `Control ${index + 1}`, scope: 'global', path: `/globals/fixture.c${index}` },
    ...{ widget: { kind: 'slider', min: 0, max: 10 }, default: 1 },
  }));
  const subcategories = Array.from({ length: 12 }, (_, index) => ({
    ...{ id: `chip${index}`, label: `Chip ${index + 1}`, kind: 'controls', controls: controls.map(({ id }) => id) },
  }));
  const editorCategories = Array.from({ length: 6 }, (_, index) => ({
    ...{ id: `category${index}`, label: `Category ${index + 1}`, icon: 'sliders', canvas: 'arena', subcategories },
  }));
  await openShell(page, 'Goblin Cellar', { manifest: { editorCategories, controls } });
  /* The game's own Back is on screen too. */
  await gameFrame(page)!.evaluate(() => {
    const { __fixture: fixture } = window as unknown as { __fixture: { send(type: string, payload: unknown): void } };
    fixture.send('host.back', { enabled: true });
  });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const panel = page.locator('[data-editor-nav="bottom"], [data-editor-nav="right"]');
  await expect(panel.getByRole('slider', { name: 'Control 1', exact: true })).toBeEnabled();
  for (const [width, height] of [
    [375, 667],
    [360, 640],
    [667, 375],
    [740, 360],
    [1024, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (let state = 0; state < 2; state++) {
      await back.click({ trial: true });
      await expectClear(page, { width, height });
      await page.getByRole('button', { name: /the tools$/ }).click();
    }
    await panel.getByRole('button', { name: 'Collapse the panel' }).click();
    await expectClear(page, { width, height });
    await panel.getByRole('button', { name: 'Chip 12', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Collapse the panel' })).toBeVisible();
    await page.getByRole('button', { name: 'Category 6', exact: true }).click();
    await page.getByRole('button', { name: 'Category 1', exact: true }).click();
  }
});

test('folded navs stay folded after a reload, at that screen size only', async ({ page }) => {
  await page.setViewportSize(landscape);
  await openShell(page, 'Goblin Cellar');
  await fold(page);
  await page.reload();
  for (const name of ['Show the categories', 'Select tool, show the tools', 'Show the panel'])
    await expect(page.getByRole('button', { name })).toBeVisible();
  await page.setViewportSize(desktop);
  for (const name of folds) await expect(page.getByRole('button', { name })).toBeVisible();
});

test('the message bar is the conversation itself: its draft stays while the chat opens and folds and the game plays', async ({
  page,
}) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  const running = await instance(page);
  await page.route('**/api/v1/jobs', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 500, json: { error: 'internal' } })
      : route.fallback(),
  );
  const field = page.locator('#edit-chat aiur-composer textarea');
  const minimise = page.getByRole('button', { name: 'Minimise' });
  await field.click();
  await expect(minimise).toBeVisible();
  await expect(field).toBeFocused();
  await field.fill('Make the goblins faster');
  await minimise.click();
  await expect(minimise).toBeHidden();
  await expect(field).toHaveValue('Make the goblins faster');
  await expectClear(page, portrait);

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(navs(page)).toHaveCount(0);
  await expect(page.locator('.ev').getByRole('link', { name: /^Minerals/ })).toBeVisible();
  await expect(field).toHaveValue('Make the goblins faster');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(navs(page)).toHaveCount(3);

  await field.press('Enter');
  await expect(page.locator('#edit-chat [role="alert"]')).toHaveText('Message not sent. (send: api_500)');
  await expect(field).toHaveValue('Make the goblins faster');
  expect(await instance(page), 'the same game kept running').toBe(running);
});

test('Resources opens for the edited game and goes back to the same running editor', async ({ page }) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  const other = gamesResources.games[0]!;
  await page.route('**/api/v1/energy/resources', (route) =>
    route.fulfill({ json: { ...gamesResources, games: [other, { ...other, id: 'game', title: 'Goblin Cellar' }] } }),
  );
  const running = await instance(page);
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: 'Map' }).click();
  await page.locator('.ev').getByRole('link', { name: 'Minerals 62 percent, Gas 40 percent' }).click();
  await expect(page).toHaveURL(/\/g\/game\/resources\?mode=edit/);
  await expect(page.getByText('This game, this period')).toBeVisible();
  await expect(page.getByText(other.title)).toHaveCount(0);
  await expect(page.locator('.ogm-board.ev')).toBeHidden();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Map', exact: true, pressed: true })).toBeVisible();
  expect(await instance(page), 'the same game kept running').toBe(running);
});

test('a controller’s shoulder buttons step through the navs', async ({ page }) => {
  await page.setViewportSize(desktop);
  await openShell(page, 'Goblin Cellar');
  const zone = () =>
    page.evaluate(() => document.activeElement?.closest('[data-focus-zone]')?.getAttribute('data-focus-zone'));
  const seen = new Set<string>();
  for (let press = 0; press < 6; press++) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ogm:zone', { detail: 'next' })));
    seen.add((await zone()) ?? 'none');
  }
  expect([...seen]).toEqual(expect.arrayContaining(['editor-bar', 'editor-rail', 'editor-palette']));
});

test('a game whose places are not all filled keeps today’s editor', async ({ page }) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  /* A player's browser has no preview switch. */
  await page.addInitScript(() => localStorage.removeItem('ogm.editor.shell'));
  await page.reload();
  await expect(page.locator('summary[aria-label="Game editor"]')).toBeVisible();
  await expect(page.locator('.ogm-board.ev')).toHaveCount(0);
});

const folds = ['Collapse the categories', 'Collapse the tools', 'Collapse the panel'];

async function fold(page: Page) {
  for (const name of folds) await page.getByRole('button', { name }).click();
}

const navs = (page: Page) => page.locator('[data-editor-nav]').filter({ visible: true });
const instance = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __fixture: { instance: string } }).__fixture.instance);

/** What can be pressed outside the game: at most three navs, all on the page and none over another. */
async function expectClear(page: Page, size: { width: number; height: number }) {
  expect(await navs(page).count()).toBeLessThanOrEqual(3);
  const parts = await page.evaluate(() =>
    [
      '[data-editor-nav]',
      '.ctop .mode',
      '.ctop .res',
      '.ctop > .r > .orb',
      '.studio-menu-button',
      '#edit-chat',
    ].flatMap((selector) =>
      [...document.querySelectorAll(selector)]
        .filter((node) => node.getClientRects().length > 0)
        .map((node) => {
          const { left, top, right, bottom } = node.getBoundingClientRect();
          return { name: node.getAttribute('aria-label') ?? selector, left, top, right, bottom };
        }),
    ),
  );
  for (const [index, a] of parts.entries()) {
    const inside = a.left >= 0 && a.top >= 0 && a.right <= size.width && a.bottom <= size.height;
    expect(inside, `${a.name} is on the page: ${JSON.stringify(a)}`).toBe(true);
    for (const b of parts.slice(index + 1)) {
      const over = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(over, `${a.name} covers ${b.name}`).toBe(false);
    }
  }
}
