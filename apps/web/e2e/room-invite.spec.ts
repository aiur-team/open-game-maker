import { expect, test, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

test('copies a fresh owner invite when the share sheet is unavailable', async ({ context, page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/games/game/rooms', (route) =>
    json(route, {
      roomId: 'room-1',
      grant: 'memory-only',
      pin: { gameId: 'game', branchId: 'main', buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' },
      roomsUrl: 'ws://127.0.0.1:9',
    }),
  );
  await page.route(/\/api\/v1\/rooms\/[^/]+\/invites\?link=short$/u, (route) =>
    json(route, { url: 'http://127.0.0.1:43170/castle-game/join/12bc34', code: '12bc34' }),
  );
  await page.goto('/g/game?test');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Invite' }).click();
  await expect(page.getByRole('dialog', { name: 'Invite' })).toContainText('12bc34');
  await page.getByRole('button', { name: 'Share link' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/castle-game/join/12bc34');
});

async function json(route: Route, body: unknown): Promise<void> {
  await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
}
