import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

// Ticket 2161: a card leans toward a resting or sliding thumb, but a vertical drag stays a scroll and a slide never
// opens the game; with Reduce Motion the card stays still.
test.skip(({ hasTouch }) => !hasTouch, 'touch tilt runs on the phone project');

async function open(page: Page, reducedMotion: 'reduce' | 'no-preference') {
  await page.emulateMedia({ reducedMotion });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.goto('/all?test&games=8', { waitUntil: 'domcontentloaded' });
  const tile = page.locator('[data-game-id="g_2"] .game-tile');
  await expect(tile).toBeVisible();
  await tile.scrollIntoViewIfNeeded();
  const box = (await tile.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  const at = (type: 'touchStart' | 'touchMove', x: number, y: number) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] });
  const lift = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return { tile, box, at, lift };
}

const leaning = (tile: ReturnType<Page['locator']>) =>
  tile.evaluate((element) => getComputedStyle(element).transform !== 'none');

test('leans toward a sliding thumb and eases back without opening the game', async ({ page }) => {
  const { tile, box, at, lift } = await open(page, 'no-preference');
  const resting = await tile.evaluate((element) => getComputedStyle(element).transform);
  const y = box.y + box.height / 2;
  await at('touchStart', box.x + box.width * 0.2, y);
  for (let step = 1; step <= 6; step += 1) await at('touchMove', box.x + box.width * (0.2 + step * 0.1), y);
  await expect(tile).toHaveClass(/is-tilting/);
  expect(await leaning(tile)).toBe(true);
  await lift();
  await expect(tile).not.toHaveClass(/is-tilting/);
  await expect.poll(() => tile.evaluate((element) => getComputedStyle(element).transform)).toBe(resting);
  await page.waitForTimeout(500);
  await expect(page.locator('[data-game-id="g_2"]')).not.toHaveClass(/is-selected/);
});

test('a vertical drag still scrolls the list and a tap still opens the game', async ({ page }) => {
  const { tile, box, at, lift } = await open(page, 'no-preference');
  // The tile sits low in the list, so a downward drag on it scrolls the page back up.
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(160);
  const x = box.x + box.width / 2;
  await at('touchStart', x, box.y + 10);
  for (let step = 1; step <= 8; step += 1) await at('touchMove', x, box.y + 10 + step * 20);
  await lift();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(before);
  await expect(tile).not.toHaveClass(/is-tilting/);
  await tile.tap();
  await expect(page.locator('[data-game-id="g_2"]')).toHaveClass(/is-selected/);
});

test('stays still with Reduce Motion on', async ({ page }) => {
  const { tile, box, at, lift } = await open(page, 'reduce');
  await at('touchStart', box.x + box.width - 8, box.y + 8);
  await at('touchMove', box.x + box.width - 4, box.y + 6);
  expect(await leaning(tile)).toBe(false);
  await expect(tile).not.toHaveClass(/is-tilting/);
  await lift();
});
