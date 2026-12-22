import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/** From now on no request reaches the API. The result brings the connection back. */
async function goOffline(page: Page) {
  const offline = (route: Route) => route.abort('internetdisconnected');
  await page.route('**/api/v1/**', offline);
  return () => page.unroute('**/api/v1/**', offline);
}

test('keeps the changes made while the server is away, says that they are not saved, and saves them later', async ({
  page,
}) => {
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await page.goto('/g/game?mode=edit&test');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dark = page.getByRole('switch', { name: 'Dark' });
  const notSaved = page.locator('.notify-stack').getByText('Not saved yet', { exact: true });
  await button('Settings').click();
  await expect(dark).not.toBeChecked();

  const comeBack = await goOffline(page);
  await dark.click();
  await expect(notSaved).toBeVisible();
  /* Longer than a few quick tries take. */
  await page.waitForTimeout(4_000);
  await expect(notSaved).toBeVisible();
  await expect(dark).toBeChecked();
  await button('Undo').click();
  await expect(dark).not.toBeChecked();
  await button('Redo').click();
  await expect(dark).toBeChecked();
  expect(api.transactions).toEqual([]);

  await comeBack();
  const values = () =>
    api.transactions.map(({ commands: [command] }) => (command?.op === 'set' ? command.value : command?.op));
  await expect.poll(values, { timeout: 15_000 }).toEqual([true, 'reset', true]);
  expect(api.transactions.map(({ baseRev }) => baseRev)).toEqual([4, 5, 6]);
  await expect(notSaved).toHaveCount(0);

  await page.reload();
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await button('Settings').click();
  await expect(dark).toBeChecked();
});
