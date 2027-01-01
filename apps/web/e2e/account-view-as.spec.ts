import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';
import { GAMES_PAGE } from './support/games-page';

const admin = {
  user: { id: 'u1', email: 'kim@example.com' },
  platformRole: 'admin',
  capability: 'creator',
  requireGameGrants: false,
  name: 'Kim',
  nameSetupRequired: false,
};

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// Kevin's acceptance (#2254): an admin who picks Player loses Admin, then gets it back, and the server role is
// never asked to change. Stills sit beside the Account artboard at 390x844 and 844x390.
test('an admin views the app as a Player and back from Account', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  const writes: string[] = [];
  await page.route('**/api/v1/me', (route) => json(route, admin));
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    /* Telemetry posts whenever the page sends a batch; only account writes matter here. */
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET' && !path.startsWith('/api/v1/telemetry/'))
      writes.push(`${request.method()} ${path}`);
    return route.fallback();
  });

  for (const [name, size] of [
    ['portrait', { width: 390, height: 844 }],
    ['landscape', { width: 844, height: 390 }],
  ] as const) {
    if (testInfo.project.name !== 'phone') break;
    await page.setViewportSize(size);
    await page.goto('/settings/account');
    await expect(page.getByRole('group', { name: 'View as' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(300);
    await artifactShot(page, { path: testInfo.outputPath(`account-${name}.png`) });
  }

  await page.goto('/settings/account');
  const viewAs = page.getByRole('group', { name: 'View as' });
  await expect(page.locator('.account-profile .ogm-glass-tag')).toHaveText('Admin');
  await viewAs.getByRole('button', { name: 'Player' }).click();
  await expect(viewAs.getByRole('button', { name: 'Player' })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/admin');
  await expect(page).toHaveURL(/\/settings\/account$/);
  await page.goto('/new');
  await expect(page).toHaveURL(GAMES_PAGE);

  await page.goto('/settings/account');
  await page.getByRole('group', { name: 'View as' }).getByRole('button', { name: 'Admin' }).click();
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/settings\/people$/);
  expect(writes).toEqual([]);
});
