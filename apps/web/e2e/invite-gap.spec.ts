import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

// A page load boots the whole app; on a busy CI runner its first render can take longer than the default (#3469).
const APP_BOOT = { timeout: 30_000 };

const room = {
  roomId: 'room-1',
  grant: 'memory-only',
  pin: { gameId: 'game', branchId: 'main', buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' },
  roomsUrl: 'ws://127.0.0.1:9',
};

// #3912: friends open their invites on mobile data. A lost request says nothing about the invite.
for (const { what, address, request, answer, place } of [
  {
    what: 'an emailed invite',
    address: '/welcome?invite=invite-1',
    request: '**/api/v1/invites/invite-1/accept',
    answer: { kind: 'play', gameId: 'game' },
    place: /\/g\/game$/,
  },
  {
    what: 'a room link',
    address: '/join/invite-1',
    request: '**/api/v1/join/invite-1',
    answer: room,
    place: /\/g\/game\?v=main&room=room-1&mode=play$/,
  },
]) {
  for (const lost of [1, 3]) {
    test(`${what} opens by itself after ${lost} lost request${lost > 1 ? 's' : ''}`, async ({ page }) => {
      await installGameApi(page);
      await installAuthRoutes(page, { signedIn: true });
      let asked = 0;
      await page.route(request, (route) => ((asked += 1) <= lost ? route.abort() : route.fulfill({ json: answer })));

      await page.goto(address);
      if (lost > 1) {
        const message = page.getByRole('alert');
        await expect(message).toContainText('Could not open your invite.', APP_BOOT);
        await expect(message.getByRole('button', { name: 'Try again' })).toBeVisible();
      }
      // Nobody touches the page.
      await expect(page).toHaveURL(place, APP_BOOT);
      expect(asked).toBe(lost + 1);
    });
  }
}

test('a friend who looks at the email again keeps the page and the typed digits', async ({ page }) => {
  await installAuthRoutes(page);
  await page.goto('/join/invite-1');
  await page.getByLabel('Email').fill('kim@example.com', APP_BOOT);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  const code = page.getByLabel('Enter code');
  await code.fill('123');

  // Back from the mail app: the page asks who is signed in, and the answer takes a while.
  let asked = 0;
  let answer = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/auth/get-session*', async (route) => {
    asked += 1;
    await slow;
    await route.fulfill({ json: null });
  });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => asked).toBe(1);
  await expect(code).toHaveValue('123');
  answer();
  await expect(code).toHaveValue('123');
});
