import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

/* Kevin, 2026-12-22, on a player's menu: "why does this menu differ from standard menu button menu? it shouldnt". */
test('a player gets from the games list to Settings with the keyboard, and signs out there', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
  );
  let signedOut = 0;
  await page.route('**/auth/sign-out', (route) => {
    signedOut += 1;
    return route.fulfill({ json: { success: true } });
  });
  await page.goto('/all?test');
  const orb = page.getByRole('button', { name: 'Menu' });
  await orb.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Menu' });
  const closeButton = menu.getByRole('button', { name: 'Close menu' });
  await expect(closeButton).toBeFocused();
  await expect(menu.getByRole('button', { name: /^Minerals .*, Gas / })).toBeVisible();
  await expect(menu.locator('.studio-library-places').locator('button, a')).toHaveText([
    'Catalogue',
    'Report a bug',
    'Settings',
    'Sign out',
  ]);
  const [sheet, close] = [(await menu.boundingBox())!, (await closeButton.boundingBox())!];
  expect(sheet.x + sheet.width - (close.x + close.width)).toBeLessThan(20);

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(orb).toBeFocused();

  await page.keyboard.press('Enter');
  for (const row of ['Catalogue', 'Report a bug', 'Settings']) {
    await page.keyboard.press('Tab');
    await expect(menu.locator('button:focus, a:focus')).toHaveText(row);
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings/);
  await expect(menu).toBeHidden();

  await orb.click();
  await menu.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => signedOut).toBe(1);
});

/* Kevin, 2026-12-22, on the pause menu: "this is the menu i expect on esc or menu button click". */
test('Escape and the Menu button open the pause menu of a game that is still loading', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/artifacts/bytes/**', () => {});
  await page.goto('/g/game?test');
  const orb = page.getByRole('button', { name: 'Menu' });
  await expect(orb).toBeVisible();
  const menu = page.getByRole('dialog', { name: 'Game menu' });
  await page.keyboard.press('Escape');
  await expect(menu.getByRole('button', { name: 'Resume' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await orb.click();
  await menu.getByRole('button', { name: 'Leave game' }).click();
  await expect(page).toHaveURL(/\/all/);
});
