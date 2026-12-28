import { expect, test, type Locator } from '@playwright/test';

import { lobbyRoom } from './support/lobby-room';

test.use({ serviceWorkers: 'block' });

// Issue 3897: the window with the link closed by itself the moment the host's page was connected to the new room.
for (const game of [true, false]) {
  const behind = game ? 'the game’s own lobby' : 'the app’s lobby';
  test(`Invite in a running game keeps its link open over ${behind}`, async ({ page, isMobile }) => {
    const press = (target: Locator) => (isMobile ? target.tap() : target.click());
    const { joined, seat, load, close } = await lobbyRoom(page, { user: 'host', game });
    try {
      await page.route('**/api/v1/games/game/rooms', (route) => route.fulfill({ json: joined }));
      await page.route(/\/api\/v1\/rooms\/[^/]+\/invites\?link=short$/u, (route) =>
        route.fulfill({ json: { url: 'https://maker.test/join/invite-1', code: 'ABCD' } }),
      );
      load();
      await page.goto('/g/game?test');
      const running = page.frameLocator('.game-frame iframe');
      await expect(running.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 30_000 });
      for (const name of ['Menu', 'More', 'Invite']) {
        await press(page.getByRole('button', { name, exact: true }));
      }

      await expect.poll(() => seat()?.connected).toBe(true);
      await expect(running.getByText('host: waiting')).toBeAttached();
      const invite = page.getByRole('dialog', { name: 'Invite' });
      await expect(invite).toContainText('ABCD');
      await press(invite.getByRole('button', { name: 'Close' }));
      await expect(invite).toHaveCount(0);

      await press((game ? running : page.locator('.room-lobby')).getByRole('button', { name: 'Ready' }));
      await expect.poll(() => seat()?.ready).toBe(true);
    } finally {
      await close();
    }
  });
}
