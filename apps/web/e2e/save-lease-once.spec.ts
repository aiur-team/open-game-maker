import { expect } from '@playwright/test';

import { signIn, test } from './support/auth-system';
import { bridgeOrigin, bridgeState, gameFrame } from './support/visibility';

test.use({ hasTouch: true, serviceWorkers: 'block' });

/**
 * Each upload takes the lease once on its way up. Focus moving from the game's frame to the app's own Menu is not the
 * player coming back to this device, so it asks for no takeover of its own.
 */
test('one save lease per upload, none for focus moving out of the game', async ({ page, system }, testInfo) => {
  test.skip(testInfo.project.name.endsWith('phone'), 'the lease does not depend on the screen');
  test.setTimeout(180_000);
  await signIn(page, system);
  system.seedChat();
  const game = await system.seedEditor();
  await page.route(
    (url) => url.origin === bridgeOrigin,
    async (route) => {
      const { pathname, search } = new URL(route.request().url());
      const target = new URL(pathname + search, game.origin).href;
      await route.fulfill({ response: await route.fetch({ url: target, maxRedirects: 0 }) });
    },
  );
  const sent: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/saves/lease') && request.method() === 'POST') sent.push(`lease ${request.postData()}`);
    if (pathname.includes('/saves/') && request.method() === 'PUT') sent.push('PUT');
  });
  await page.goto(`/g/${game.gameId}?test`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => bridgeState(page), { timeout: 90_000 }).toBe('ready');
  await expect.poll(() => sent.length).toBeGreaterThan(0);

  await gameFrame(page)!.locator('canvas').first().click();
  await page.getByRole('button', { name: 'Menu', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await page.waitForTimeout(4_000);
  const puts = sent.filter((line) => line === 'PUT').length;
  expect(
    sent.filter((line) => line.startsWith('lease')),
    sent.join('\n'),
  ).toHaveLength(1 + puts);
});
