import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

// #2255: a request refused at zero Minerals shows the approved LimitReached sheet (prototypes/ogm-glass/
// LimitReached.html) with the real reset time and the request kept, at phone portrait and phone landscape.
const RESETS_AT = '2026-12-10T17:00:00.000Z';

test('an edit-chat request refused at zero Minerals shows the Limit reached sheet and keeps the request', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The viewport is set here; one browser covers it');
  test.slow(); /* the game frame renders behind the sheet */
  await page.setViewportSize({ width: 390, height: 844 });
  const reminders: unknown[] = [];
  await openEditChat(page, reminders);
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  await composer.locator('textarea').fill('Make the torches warmer');
  await composer.locator('textarea').press('Enter');

  const sheet = page.getByRole('dialog', { name: 'Out of Minerals' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Playing and editing by hand stay free.');
  await expect(sheet).toContainText('“Make the torches warmer” is saved');
  await page.waitForTimeout(700); /* the sheet's spring entrance */
  await artifactShot(page, { path: testInfo.outputPath('limit-reached-390x844.png') });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(300);
  await artifactShot(page, { path: testInfo.outputPath('limit-reached-844x390.png') });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.waitForTimeout(300);
  await artifactShot(page, { path: testInfo.outputPath('limit-reached-1180x820.png') });

  await sheet.getByRole('button', { name: 'Remind me' }).click();
  await expect(sheet.getByRole('button', { name: 'Reminder set' })).toBeDisabled();
  expect(reminders).toEqual([{ at: RESETS_AT, request: 'Make the torches warmer', url: '/g/game?mode=edit' }]);

  // After the reset the request is back in the composer, ready to send again.
  await page.evaluate(() =>
    localStorage.setItem(
      'ogm.limit-request.edit-game-main',
      JSON.stringify({ text: 'Make the torches warmer', resetsAt: '2000-01-01T00:00:00.000Z' }),
    ),
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Chat' }).click();
  await expect(page.locator('.edit-workspace-chat aiur-composer textarea')).toHaveValue('Make the torches warmer');
  await expect(page.getByRole('dialog', { name: 'Out of Minerals' })).toHaveCount(0);
});

async function openEditChat(page: Page, reminders: unknown[]): Promise<void> {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css; charset=utf-8', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  // Registered after installGameApi, so these win over its catch-all.
  await page.route('**/api/v1/me/commands**', (route) => json(route, { commands: [], sessions: [] }));
  await page.route('**/api/v1/me/core-commands', (route) => json(route, { commands: [], targets: [] }));
  await page.route('**/api/v1/me', (route) =>
    json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' }),
  );
  await page.route('**/api/v1/me/executor/thread', (route) => json(route, {}, 403));
  await page.route('**/api/v1/energy', (route) =>
    json(route, { level: 'critical', preference: 'balanced', windows: [], services: [] }),
  );
  await page.route('**/api/v1/energy/reminders', async (route) => {
    reminders.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/v1/games/game/branches', (route) => json(route, { branches: [] }));
  await page.route('**/api/v1/games', (route) => json(route, { games: [] }));
  await page.route('**/api/v1/budget/status', (route) => json(route, { unitLabel: 'coins' }));
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'forbidden' }, 403));
  await page.route('**/api/v1/voice/dictation-token', (route) => json(route, { error: 'forbidden' }, 403));
  await page.route('**/api/v1/jobs', (route) =>
    route.request().method() === 'POST'
      ? json(
          route,
          {
            error: 'energy_limit_reached',
            reason: 'weekly_user',
            window: 'week',
            remainingUnits: 0,
            resetsAt: RESETS_AT,
            offers: ['ask_admin'],
          },
          402,
        )
      : route.fallback(),
  );
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.edit-workspace')).toBeVisible();
  await page.getByRole('button', { name: 'Chat' }).click();
  await expect(page.locator('.edit-workspace-chat aiur-composer')).toBeVisible();
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
