import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

async function openList(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.addInitScript(() => history.replaceState({ usr: { spotlightDismissed: true }, key: 'grid', idx: 0 }, ''));
  await page.goto('/all?test&games=12', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-game-id="g_2"] .game-tile')).toBeVisible();
}

const selected = (page: Page) => page.evaluate(() => getSelection()?.toString() ?? '');
const middle = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('a mouse drag leans the cards, selects no text and opens no game', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openList(page);
  const grid = page.locator('.games-grid');
  const other = page.locator('[data-game-id="g_2"] .game-tile');
  const from = await middle(page, '[data-game-id="g_1"] .game-tile');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 20, { steps: 6 });
  await expect(grid).toHaveAttribute('data-card-drag', 'mouse');
  await expect(other).toHaveCSS('transform', /^matrix3d/);
  await page.mouse.up();
  await expect(grid).not.toHaveAttribute('data-card-drag');
  await expect(other).toHaveCSS('transform', 'none');
  expect(await selected(page)).toBe('');
  await expect(page).not.toHaveURL(/spotlight=/);

  // A plain click right after it still opens the game, and a drag over its details selects nothing either.
  await page.mouse.click(from.x, from.y);
  await expect(page).toHaveURL(/spotlight=g_1/);
  await expect(page.getByRole('button', { name: 'Close game' })).toBeVisible();
  const text = await middle(page, '.game-cell-spotlight:not(.game-cell-exiting) h1');
  await page.mouse.move(text.x, text.y);
  await page.mouse.down();
  await page.mouse.move(text.x + 80, text.y + 60, { steps: 6 });
  await expect(grid).toHaveAttribute('data-card-drag', 'mouse');
  await page.mouse.up();
  expect(await selected(page)).toBe('');
});

test('a sideways finger leans the cards and an upward one still scrolls', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openList(page);
  const grid = page.locator('.games-grid');
  const from = await middle(page, '[data-game-id="g_1"] .game-tile');
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', from.x - 60, from.y);
  for (let step = 1; step <= 8; step += 1) await touch('touchMove', from.x - 60 + step * 14, from.y);
  await expect(grid).toHaveAttribute('data-card-drag', 'touch');
  await expect(page.locator('[data-game-id="g_2"] .game-tile')).toHaveCSS('transform', /^matrix3d/);
  await touch('touchEnd');
  await expect(grid).not.toHaveAttribute('data-card-drag');
  await expect(page).not.toHaveURL(/spotlight=/);

  await touch('touchStart', from.x, from.y);
  for (let step = 1; step <= 8; step += 1) await touch('touchMove', from.x, from.y - step * 14);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(20);
  await expect(grid).not.toHaveAttribute('data-card-drag');
  await touch('touchEnd');
});

test('Reduce Motion keeps the cards still, and a drag still selects no text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openList(page);
  const from = await middle(page, '[data-game-id="g_1"] .game-tile');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 40, { steps: 6 });
  await expect(page.locator('.games-grid')).not.toHaveAttribute('data-card-drag');
  await expect(page.locator('[data-game-id="g_2"] .game-tile')).toHaveCSS('transform', 'none');
  await page.mouse.up();
  expect(await selected(page)).toBe('');
});
