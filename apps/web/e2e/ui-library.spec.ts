import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';

/* The UI library catalogue (core #2422) is Kevin's and the agents' place to find shared components: admin only. */
test.use({ serviceWorkers: 'block' });
/* The first check after goto waits for a cold app boot, the session and /me round trips and the whole catalogue's first
   render; on a loaded CI runner that took over 5 s (#3078, #3079). */
const boot = { timeout: 15_000 };

async function installMe(page: Page, platformRole: 'admin' | 'none') {
  await page.route('**/api/v1/**', (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/me') {
      return route.fulfill({
        json: { user: { id: 'u1', email: 'kim@example.com' }, platformRole, capability: 'creator' },
      });
    }
    return route.fulfill({ status: 404, json: { code: 'NOT_MOCKED', path } });
  });
}

test('opens a collection from its deep link for an admin', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');

  await page.goto('/settings/tools/ui#forms');

  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible(boot);
  await expect(page.getByRole('heading', { name: 'Forms' })).toBeInViewport();
  await expect(page.getByTestId('specimen-glass-button').getByRole('button', { name: 'Edit' })).toBeVisible();
});

// #5227: a tool feels like a page of Settings. The samples of other headers on this page must not change its own.
test('has the title, Back and Menu of Settings', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  const title = page.locator('.studio-page-header h1');
  const parts = [
    page.locator('.studio-page-header').getByRole('button', { name: 'Back' }),
    title,
    page.locator('.studio-menu-button'),
  ];
  const look = (element: Element) => {
    const { background, border, boxShadow } = getComputedStyle(element);
    return { background, border, boxShadow };
  };
  const header = () =>
    Promise.all(parts.map(async (part) => ({ box: await part.boundingBox(), look: await part.evaluate(look) })));

  await page.goto('/settings/tools');
  await expect(title).toHaveText('Settings', boot);
  await expect(page.getByRole('link', { name: 'UI library' })).toBeVisible();
  const settings = await header();
  expect(settings.every(({ box }) => box)).toBe(true);
  await page.goto('/settings/tools/ui');
  await expect(title).toHaveText('UI library', boot);
  await expect.poll(header).toEqual(settings);
});

test('uses the shared edge on tinted cards as well as ordinary cards', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/settings/tools/ui#cards');

  const cards = page.getByTestId('specimen-glass-pane');
  const plain = cards.locator('.ogm-glass-pane').first();
  const tinted = cards.locator('.ogm-glass-pane.ogm-tint');
  await expect(tinted).toBeVisible(boot);
  const rim = (element: Element) => getComputedStyle(element, '::before').boxShadow;
  expect(await tinted.evaluate(rim)).toBe(await plain.evaluate(rim));
  expect(await tinted.evaluate(rim)).not.toBe('none');
  expect(await tinted.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
    await plain.evaluate((element) => getComputedStyle(element).backgroundColor),
  );
});

test('keeps the catalogue behind admin access', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'none');

  await page.goto('/settings/tools/ui');

  await expect(page).toHaveURL(/\/settings\/account$/, boot);
});
