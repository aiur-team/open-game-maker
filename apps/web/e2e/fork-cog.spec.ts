import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { artifactShot } from './support/artifact-shot';

test('shows Forks in the game settings cog on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the test captures the phone layout');
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: fixture.games.map((game) => ({ ...game, canManageAccess: true })) } }),
  );
  await page.route('**/api/v1/games/*/access', (route) => route.fulfill({ json: { users: [] } }));
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
  await page.locator('.mf-tool').scrollIntoViewIfNeeded();
  await artifactShot(page, { path: testInfo.outputPath('games-cog-phone.png'), scale: 'css' });
  await expect(page.locator('.mf-tool').getByRole('button', { name: /^Forks/ })).toBeVisible();
});
