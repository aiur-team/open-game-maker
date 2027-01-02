import { expect, test } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });

/* Kevin 2026-12-20 (#3499): a game with no build and an empty scene has no editor yet, so it shows coming soon with the chat. */
test('shows coming soon with a working chat for a game with no build and an empty scene', async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  let request: unknown;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/jobs' && route.request().method() === 'POST') {
      request = route.request().postDataJSON();
      return route.fulfill({ status: 202, json: { jobId: 'job' } });
    }
    if (path === '/api/v1/games/game/branches/main/design')
      return route.fulfill({ json: { rev: 0, buildId: null, doc: { schemaVersion: 1, globals: {}, entities: {} } } });
    if (path === '/api/v1/games/game/scenery/source')
      return route.fulfill({
        json: {
          scene: {
            version: 1,
            items: [],
            terrain: [],
            lighting: 'warm-forest',
            camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
          },
          assets: [],
        },
      });
    return route.fallback();
  });
  await page.goto('/g/game?mode=edit&test');
  await expect(page.locator('.game-loading-coming-soon')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('Game editor')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Mode' })).toHaveCount(0);
  await expect(page.locator('.game-frame canvas')).toHaveCount(0);
  /* No chat drawer until the first message: only the message bar shows, and sending opens the drawer. */
  await expect(page.getByRole('button', { name: 'Chat' })).toHaveCount(0);
  const composer = page.locator('.edit-workspace-chat.library-composer aiur-composer');
  await expect(composer).toBeVisible();
  await composer.locator('textarea').fill('Let me paint paths in the editor');
  await composer.locator('textarea').press('Enter');
  await expect
    .poll(() => JSON.stringify(request ?? null), { timeout: 30_000 })
    .toContain('Let me paint paths in the editor');
  await expect(page.locator('.edit-workspace-chat [role="alert"]')).toHaveCount(0);
  await expect(page.locator('.edit-workspace-chat')).not.toHaveClass(/library-composer/);
  await expect(page.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.screen-error')).toHaveCount(0);
  expect(api.transactions).toHaveLength(0);
  await artifactShot(page, { path: testInfo.outputPath('scenery-coming-soon.png') });
});
