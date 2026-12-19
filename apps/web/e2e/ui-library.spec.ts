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

  await page.goto('/admin/ui#forms');

  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible(boot);
  await expect(page.getByRole('heading', { name: 'Forms' })).toBeInViewport();
  await expect(page.getByTestId('specimen-glass-button').getByRole('button', { name: 'Edit' })).toBeVisible();
});

test('shows a pack count in the asset badge specimen', async ({ page }, info) => {
  await page.route('**/*', (route) => {
    const hostname = new URL(route.request().url()).hostname;
    return hostname === '127.0.0.1' || hostname === 'localhost' ? route.fallback() : route.abort();
  });
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui#asset-tile');
  const specimen = page.getByTestId('specimen-asset-tile');
  await expect(specimen.getByLabel('3 packs')).toBeVisible();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await specimen.scrollIntoViewIfNeeded();
    await info.attach(`library-pack-count-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  }
});

test('uses the shared rim on tinted cards as well as ordinary cards', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui#cards');

  const cards = page.getByTestId('specimen-glass-pane');
  const plain = cards.locator('.ogm-glass-pane').first();
  const tinted = cards.locator('.ogm-glass-pane.ogm-tint');
  await expect(tinted).toBeVisible(boot);
  const rim = (element: Element) => getComputedStyle(element, '::before').backgroundImage;
  expect(await tinted.evaluate(rim)).toBe(await plain.evaluate(rim));
  expect(await tinted.evaluate(rim)).not.toBe('none');
  expect(await tinted.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(
    await plain.evaluate((element) => getComputedStyle(element).backgroundColor),
  );
});

test('keeps the catalogue behind admin access', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'none');

  await page.goto('/admin/ui');

  await expect(page).toHaveURL(/\/all$/, boot);
});
