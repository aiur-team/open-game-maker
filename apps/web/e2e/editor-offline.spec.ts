import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { openShell } from './support/editor-shell';
import { installGameApi } from './support/mock-game-api';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/** From now on no request reaches the API, and the browser says so. The result brings the connection back. */
async function goOffline(page: Page) {
  const offline = (route: Route) => route.abort('internetdisconnected');
  await page.route('**/api/v1/**', offline);
  await page.context().setOffline(true);
  return async () => {
    await page.unroute('**/api/v1/**', offline);
    await page.context().setOffline(false);
  };
}

/** The controls that the words lie on. */
const covered = (words: Locator) =>
  words.evaluate((toast) => {
    const over = toast.getBoundingClientRect();
    return [...document.querySelectorAll('button, a, input')]
      .filter((control) => {
        const under = control.getBoundingClientRect();
        const isOutside =
          under.right <= over.left || under.left >= over.right || under.bottom <= over.top || under.top >= over.bottom;
        return !isOutside && control.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      })
      .map((control) => control.getAttribute('aria-label') ?? control.textContent);
  });

for (const editor of ['today’s', 'the new'])
  test(`says so on none of the controls of ${editor} editor`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'sets its own viewports');
    await page.setViewportSize({ width: 390, height: 844 });
    if (editor === 'the new') await openShell(page, 'Goblin Cellar');
    else {
      await installAuthRoutes(page, { signedIn: true });
      await installGameApi(page);
      await page.goto('/g/game?mode=edit&test');
    }
    await expect.poll(() => bridgeState(page)).toBe('ready');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await goOffline(page);
    if (editor === 'the new') await page.getByRole('slider', { name: 'Damage' }).fill('1.5');
    else await page.getByRole('switch', { name: 'Dark' }).click();
    const words = page.locator('.notify-stays');
    await expect(words).toHaveText('Not saved yet');
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [390, 844],
      [844, 390],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => covered(words), { message: `${width}x${height}` }).toEqual([]);
    }
  });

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
  const values = () =>
    api.transactions.map(({ commands: [command] }) => (command?.op === 'set' ? command.value : command?.op));
  await button('Settings').click();
  await dark.click();
  await expect.poll(values).toEqual([true]);

  const comeBack = await goOffline(page);
  await dark.click();
  await expect(notSaved).toBeVisible();
  /* After that long the page reads the design again once it is back online, and it has changed since it was loaded. */
  await page.waitForTimeout(10_000);
  await expect(notSaved).toBeVisible();
  await expect(dark).not.toBeChecked();
  await button('Undo').click();
  await expect(dark).toBeChecked();
  await button('Redo').click();
  await expect(dark).not.toBeChecked();
  expect(values()).toEqual([true]);

  await comeBack();
  await expect.poll(values, { timeout: 15_000 }).toEqual([true, false, true, false]);
  expect(api.transactions.map(({ baseRev }) => baseRev)).toEqual([4, 5, 6, 7]);
  await expect(notSaved).toHaveCount(0);

  await page.reload();
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await button('Settings').click();
  await expect(dark).not.toBeChecked();
});

test('saves a change that was waiting when the page closed, as soon as the editor is open again', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  const dark = page.getByRole('switch', { name: 'Dark' });
  const openSettings = async () => {
    await page.goto('/g/game?mode=edit&test');
    await expect.poll(() => bridgeState(page)).toBe('ready');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
  };
  await openSettings();
  const comeBack = await goOffline(page);
  await dark.click();
  await expect(page.locator('.notify-stays')).toHaveText('Not saved yet');
  /* The browser does not ask, or the page would stay. */
  await page.goto('about:blank');
  await comeBack();
  expect(api.attempts).toEqual([]);

  await openSettings();
  await expect(dark).toBeChecked();
  await expect.poll(() => api.transactions).toHaveLength(1);
  expect(api.transactions).toMatchObject([{ baseRev: 4, leaseToken: 8, commands: [{ op: 'set', value: true }] }]);
  await expect(page.locator('.notify-stays')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('unsaved')))).toEqual([]);
});

test('keeps a change that waits when the creator leaves the editor through its menu', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await page.goto('/g/game?mode=edit&test');
  await expect.poll(() => bridgeState(page)).toBe('ready');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const comeBack = await goOffline(page);
  await page.getByRole('switch', { name: 'Dark' }).click();
  await expect(page.locator('.notify-stays')).toHaveText('Not saved yet');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByLabel('Leave game').click();
  await expect(page).toHaveURL(/\/all/);
  /* The address changes before the editor closes. Until then its notice stays, and it would save the change itself. */
  await expect(page.locator('.notify-stays')).toHaveCount(0);
  await expect(page.locator('.notify-stack').getByText('Not saved yet', { exact: true })).toBeVisible();
  await comeBack();
  expect(api.transactions).toEqual([]);
  await page.goto('/g/game?mode=edit&test');
  await expect.poll(() => api.transactions).toHaveLength(1);
  expect(api.transactions).toMatchObject([{ commands: [{ op: 'set', value: true }] }]);
});
