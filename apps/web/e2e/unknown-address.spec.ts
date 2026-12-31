import { expect, test, type Locator, type Page } from '@playwright/test';

import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { installBuildRoutes } from './support/build-chat-fixtures';
import { GAMES_PAGE } from './support/games-page';

/*
 * #3652: a route that threw showed React Router's own page, "Unexpected Application Error!", with the stack below it.
 * It shows the same screen as an unknown address now. Every test runs at a phone and a desktop size.
 */

test('an unknown address says so and leads back to Games', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.goto('/no/such/page');

  const deadEnd = await wholeDeadEnd(page, 'This page doesn’t exist.');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await artifactShot(page, { path: testInfo.outputPath('unknown-address.png') });

  await deadEnd.getByRole('link', { name: 'Your games' }).click();
  // A wide window opens the first game by itself.
  await expect(page).toHaveURL(GAMES_PAGE);
  await expect(page.getByText('Moonlit Door').first()).toBeVisible();
});

test('an unknown address under a creator screen shows to a visitor who is not signed in', async ({ page }) => {
  await installAuthRoutes(page);
  await page.goto('/blobs/review/12/13');

  const deadEnd = await wholeDeadEnd(page, 'This page doesn’t exist.');
  await deadEnd.getByRole('link', { name: 'Your games' }).click();
  await expect(page).toHaveURL(/\/signin\?next=%2Fall$/);
});

test('a screen that throws inside the app shows the same screen, with Try again', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page, { brokenPicker: true });
  await page.goto('/all');

  const deadEnd = await wholeDeadEnd(page, 'Something went wrong.');
  await expect(deadEnd.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(deadEnd.getByRole('link', { name: 'Your games' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await artifactShot(page, { path: testInfo.outputPath('crash-in-app.png') });
});

test('a screen that throws outside the app chrome shows the same screen, and Try again reloads it', async ({
  page,
}, testInfo) => {
  let title: unknown = { broken: true };
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.route('**/api/v1/games/*/external-source', (route) =>
    authenticatedJson(route, {
      imported: true,
      title,
      fork: 'https://github.com/example/fork',
      upstream: 'https://github.com/example/game',
      importedRevision: 'a'.repeat(40),
      verified: true,
    }),
  );
  await page.goto('/all/game/game/source');

  const deadEnd = await wholeDeadEnd(page, 'Something went wrong.');
  await expect(deadEnd.getByRole('link', { name: 'Your games' })).toBeVisible();
  await artifactShot(page, { path: testInfo.outputPath('crash-bare.png') });

  title = 'Moonlit Door';
  await deadEnd.getByRole('button', { name: 'Try again' }).click();
  await expect(deadEnd).toHaveCount(0);
  await page.waitForLoadState();
  await expect(page.getByText('Moonlit Door').first()).toBeVisible();
});

/** The message and its buttons, whole on screen, with none of the router's page behind them. */
async function wholeDeadEnd(page: Page, message: string): Promise<Locator> {
  const deadEnd = page.locator('.dead-end');
  await expect(deadEnd).toContainText(message);
  for (const part of await deadEnd.locator('> *').all()) await expect(part).toBeInViewport({ ratio: 1 });
  await expect(page.locator('body')).not.toContainText(/Unexpected Application Error|Objects are not valid|\s+at /);
  await expect(page.locator('pre')).toHaveCount(0);
  return deadEnd;
}
