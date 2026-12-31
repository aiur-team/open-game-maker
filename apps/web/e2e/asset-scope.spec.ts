import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

const empty = { artists: [], styles: [], packs: [], subpacks: [] };
const scopeView = {
  scope: { version: 1, include: empty, exclude: empty },
  artists: [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }],
  styles: [],
  packs: [],
};

test.beforeEach(async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/telemetry/client-events', (route) => route.fulfill({ status: 204 }));
});

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Allowed assets' });
const kenneyTile = (page: Page) => sheet(page).getByRole('button', { name: /^Kenney, 1 pack/ });
const open = (page: Page) => page.goto('/g/game/assets/scope?test', { waitUntil: 'domcontentloaded' });

test('owner can edit the scope when the game design fails', async ({ page }) => {
  await page.route('**/api/v1/games/game/branches/main/design*', (route) => route.fulfill({ status: 503 }));
  await page.route('**/api/v1/games/game/assets/scope', (route) => route.fulfill({ json: scopeView }));
  await open(page);
  await kenneyTile(page).click();
  await expect(kenneyTile(page)).toHaveAttribute('data-scope-state', 'included');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('owner can retry a cold catalogue and edit an empty scope', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/v1/games/game/assets/scope', (route) => {
    reads++;
    return reads <= 2
      ? route.fulfill({ status: 503, json: { error: 'catalog_unavailable' } })
      : route.fulfill({ json: scopeView });
  });
  await open(page);
  await sheet(page).getByRole('button', { name: 'Try again' }).click();
  await kenneyTile(page).click();
  await expect(sheet(page).getByRole('button', { name: 'Save' })).toBeEnabled();
});

test('non-owner gets an access message, and leaves for the game without seeing its assets', async ({ page }) => {
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: { id: 'game', title: 'Sample', ownerId: 'someone-else', canEdit: false, visibility: 'listed' },
    }),
  );
  await open(page);
  await expect(sheet(page).getByRole('alert')).toContainText('You do not have access');
  await expect(sheet(page).getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(page.locator('.glass-asset-browser')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/g\/game(?:\?.*)?$/);
  await expect(sheet(page)).toHaveCount(0);
});

type Choices = Record<keyof typeof empty, string[]>;

/** Five artists and a style, on a server that keeps what is saved. */
async function keepScope(page: Page) {
  const server = { saved: scopeView.scope as { version: number; include: Choices; exclude: Choices }, writes: 0 };
  const artists = ['kenney', 'kaykit', 'smallscaleint', 'quaternius', 'leartes'].map((id) => ({
    id,
    label: id,
    packs: 1,
    assets: 1,
  }));
  const styles = [{ id: 'kenney-lowpoly-3d', label: 'Kenney Low Poly 3D', packs: 1, assets: 1 }];
  await page.route('**/api/v1/games/game/assets/scope', (route) => {
    if (route.request().method() !== 'PUT')
      return route.fulfill({ json: { scope: server.saved, artists, styles, packs: [] } });
    server.writes++;
    server.saved = route.request().postDataJSON().scope;
    return route.fulfill({ json: { scope: server.saved } });
  });
  return server;
}

test('choices round-trip by tap, by keyboard and by controller, at each size', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'One browser session covers every size.');
  test.setTimeout(240_000);
  const server = await keepScope(page);
  const opener = page.getByRole('button', { name: 'Asset scope' });
  const save = sheet(page).getByRole('button', { name: 'Save' });
  const tiles = sheet(page).getByRole('listitem').getByRole('button');

  // A phone: the sheet stands on the bottom edge, and Back and the title stay in reach above the shade.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(tiles).toHaveCount(5);
  const box = async () => (await sheet(page).boundingBox())!;
  expect(await box()).toMatchObject({ x: 0, width: 390 });
  const tops = await tiles.evaluateAll((all) => all.map((tile) => tile.getBoundingClientRect().top));
  expect(tops[1]).toBe(tops[0]);
  expect(tops[2]).toBeGreaterThan(tops[1]!);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/g\/game\/assets\?test/);

  await opener.click();
  await kenneyTile(page).click();
  await expect(kenneyTile(page)).toHaveAttribute('data-scope-state', 'included');
  await save.click();
  await expect(sheet(page)).toHaveCount(0);
  expect(server.saved.include.artists).toEqual(['kenney']);

  // The keyboard: focus moves into the sheet, stays in it, and goes back to the button that opened it.
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(sheet(page).getByRole('button', { name: 'Artists' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(tiles.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(sheet(page).getByRole('button', { name: 'Styles' })).toHaveAttribute('aria-pressed', 'true');
  const lowPoly = sheet(page).getByRole('button', { name: /^Low-poly 3D, 1 pack/ });
  await lowPoly.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await expect(lowPoly).toHaveAttribute('data-scope-state', 'excluded');
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(sheet(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(server.saved.exclude.styles).toEqual(['kenney-lowpoly-3d']);

  // Sideways and on a computer it floats at the right; a tap beside it closes it, and nothing is sent.
  for (const [width, height] of [
    [844, 390],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await opener.click();
    await expect(kenneyTile(page)).toHaveAttribute('data-scope-state', 'included');
    // It slides in, so its place is read until it stands.
    await expect
      .poll(async () => {
        const { x, y, width: wide, height: high } = await box();
        return [wide, width - x - wide, height - y - high].map(Math.round);
      })
      .toEqual([420, 24, 24]);
    await page.mouse.click(200, height / 2);
    await expect(sheet(page)).toHaveCount(0);
  }

  // A controller's cross and buttons arrive as these keys, sent by the page.
  const pad = (key: string) =>
    page.evaluate((name) => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      );
    }, key);
  await opener.click();
  await expect(sheet(page).getByRole('button', { name: 'Artists' })).toBeFocused();
  await pad('ArrowDown');
  await expect(kenneyTile(page)).toBeFocused();
  await pad('ArrowRight');
  await expect(tiles.nth(1)).toBeFocused();
  await pad('Escape');
  await expect(sheet(page)).toHaveCount(0);
  expect(server.writes).toBe(2);
});
