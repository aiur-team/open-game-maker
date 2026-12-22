import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

/* No game is open on the games list, so a player's menu leads to Settings and out instead (#3775). */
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
  await expect(menu.getByRole('button')).toHaveText(['', 'Report a bug', 'Sign out']);
  const [sheet, close] = [(await menu.boundingBox())!, (await closeButton.boundingBox())!];
  expect(sheet.x + sheet.width - (close.x + close.width)).toBeLessThan(20);

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(orb).toBeFocused();

  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings/);
  await expect(menu).toBeHidden();

  await orb.click();
  await menu.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => signedOut).toBe(1);
});
