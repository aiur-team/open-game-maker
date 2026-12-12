import { expect, test } from '@playwright/test';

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
});

test('artist cards still share a row above the compact breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 541, height: 844 });
  await page.route('**/api/v1/games/game/assets/scope', (route) =>
    route.fulfill({
      json: { ...scopeView, artists: [...scopeView.artists, { id: 'kaykit', label: 'KayKit', packs: 1, assets: 1 }] },
    }),
  );
  await page.goto('/g/game/assets/scope?test');
  const artists = page.getByRole('region', { name: 'Artists' }).getByRole('button');
  await expect(artists).toHaveCount(2);
  const tops = await artists.evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().top));
  expect(tops[0]).toBe(tops[1]);
});

test('owner can edit the scope when the game design fails', async ({ page }) => {
  await page.route('**/api/v1/games/game/branches/main/design*', (route) => route.fulfill({ status: 503 }));
  await page.route('**/api/v1/games/game/assets/scope', (route) => route.fulfill({ json: scopeView }));
  await page.goto('/g/game/assets/scope?test');
  await page.getByRole('button', { name: 'Kenney, 1 pack' }).click();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeEnabled();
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
  await page.goto('/g/game/assets/scope?test');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: 'Kenney, 1 pack' }).click();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeEnabled();
});

test('non-owner gets an access message and can leave the screen', async ({ page }) => {
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: { id: 'game', title: 'Sample', ownerId: 'someone-else', canEdit: false, visibility: 'listed' },
    }),
  );
  await page.goto('/g/game/assets/scope?test');
  await expect(page.getByRole('alert').filter({ hasText: 'You do not have access' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeDisabled();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/g\/game(?:\?.*)?$/);
});
