import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { supportedGame } from '../src/routes/supported-games/test-fixtures';

test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({ status: 404, json: { error: 'fixture_not_found' } }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  // Keep the browser entirely local, including incidental image and font requests.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
  });
});

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`opens the separate catalog from Games at ${viewport.name} size`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    let catalogGames: (typeof supportedGame)[] = [];
    await page.route('**/api/v1/supported-games', (route) =>
      route.fulfill({ json: { schemaVersion: 1, games: catalogGames } }),
    );
    await page.goto('/all?test&games=0');
    if (viewport.name === 'phone') await page.addStyleTag({ content: ':root { --safe-t: 47px !important; }' });
    const entry = page.getByRole('button', { name: 'Supported games' });
    expect(
      await entry.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 3));
      }),
    ).toBe(true);
    await entry.click();

    await expect(page.getByText('No supported games yet')).toBeVisible();
    await expect(page.getByText('Example game')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Back to Games', exact: true }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Back to Games', exact: true }).last().click();
    await expect(page).toHaveURL(/\/all$/);
    catalogGames = [supportedGame];
    await page.goto('/all/supported-games?test');
    const search = page.getByRole('searchbox', { name: 'Search supported games' });
    await search.fill('x'.repeat(300));
    const message = page.getByRole('heading', { name: /No games match/ });
    await expect(message).toBeVisible();
    expect(await message.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await page.getByRole('button', { name: /example game/i }).click();
    await expect(page.getByRole('combobox', { name: 'Supported release' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('keeps installed-game controls usable in phone landscape', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.route('**/api/v1/supported-games', (route) => route.fulfill({ json: { schemaVersion: 1, games: [] } }));
  await page.goto('/all?test&spotlight=g_1');
  const spotlight = page.getByRole('region', { name: 'Midnight Crumbs spotlight' });
  await expect(spotlight).toBeVisible();
  await spotlight.getByRole('button', { name: 'Play', exact: true }).click({ trial: true });
  await spotlight.getByRole('button', { name: 'Edit', exact: true }).click({ trial: true });
  await spotlight.getByRole('button', { name: 'Close game' }).click();
  await page.getByRole('button', { name: 'Supported games' }).click();
  await expect(page.getByText('No supported games yet')).toBeVisible();
});

test('searches and inspects verified releases, then returns to the filtered list', async ({ page }) => {
  await page.route('**/api/v1/supported-games', (route) =>
    route.fulfill({ json: { schemaVersion: 1, games: [supportedGame] } }),
  );
  await page.goto('/all/supported-games?test');
  const search = page.getByRole('searchbox', { name: 'Search supported games' });
  await search.fill('moon');
  await expect(page.getByText(/No games match/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await search.fill('example');
  await page.getByRole('button', { name: /example game/i }).click();
  await expect(page.getByRole('button', { name: 'Back to supported games' })).toBeFocused();
  await expect(page.getByText('Keyboard, Gamepad')).toBeVisible();
  await page.getByRole('combobox', { name: 'Supported release' }).selectOption('0.9.0');
  await expect(page.getByText('Local only')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('example');
  await expect(page.getByRole('button', { name: /example game/i })).toBeFocused();
});

test('requires sign-in before requesting the catalog', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: false });
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await page.goto('/all/supported-games');
  await expect(page).toHaveURL(/\/signin\?next=%2Fall%2Fsupported-games/);
  expect(requests).not.toContain('/api/v1/supported-games');
});

test('retries an unavailable catalog', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/supported-games', (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({ status: 503, body: '' })
      : route.fulfill({ json: { schemaVersion: 1, games: [] } });
  });
  await page.goto('/all/supported-games?test');
  await expect(page.getByRole('alert')).toContainText('Could not load supported games');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No supported games yet')).toBeVisible();
  expect(attempts).toBe(2);
});
