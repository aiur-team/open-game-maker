import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { expectAmbientGradient } from './support/ambient-gradient';

/* The UI library catalogue (core #2422) is Kevin's and the agents' place to find shared components: admin only. */
test.use({ serviceWorkers: 'block' });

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

  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Forms' })).toBeInViewport();
  for (const theme of ['dark', 'light']) {
    await expect(
      page.getByTestId(`specimen-glass-button-${theme}`).getByRole('button', { name: 'Edit' }),
    ).toBeVisible();
  }
});

test('switches and restores the app theme', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui');
  const backdrop = page.locator('.studio-backdrop > .glow-backdrop');
  const darkPill = page.getByTestId('specimen-legacy-pill-dark').locator('.glass-pill');
  const lightPill = page.getByTestId('specimen-legacy-pill-light').locator('.glass-pill');
  const darkInk = await darkPill.evaluate((element) => getComputedStyle(element).color);
  const lightInk = await lightPill.evaluate((element) => getComputedStyle(element).color);
  expect(darkInk).not.toBe(lightInk);
  await expectAmbientGradient(backdrop);
  await page.getByRole('switch', { name: 'Light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', 'light');
  await expect(darkPill).toHaveCSS('color', darkInk);
  await expect(lightPill).toHaveCSS('color', lightInk);
  await expectAmbientGradient(backdrop);
  await page.getByRole('button', { name: 'Prism' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', 'prism');
  await expect(page.getByTestId('specimen-legacy-pill-prism').locator('.glass-pill')).toHaveCSS('color', lightInk);
  await expectAmbientGradient(backdrop);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', 'prism');
  await expect(page.getByRole('switch', { name: 'Light mode' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Prism' })).toHaveAttribute('aria-pressed', 'true');
});

test('uses light-readable cover titles and unchecked borders in both light palettes', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui');
  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible({ timeout: 60_000 });

  const expectReadableComponents = async (theme: 'light' | 'prism') => {
    const cover = page.getByTestId(`specimen-glass-cover-${theme}`).getByText('Goblin Cellar');
    const checkbox = page.getByTestId(`specimen-glass-checkbox-${theme}`).getByRole('checkbox', { name: 'Effects' });
    await expect(cover).toHaveCSS('color', 'rgb(242, 234, 214)');
    await expect(checkbox).toHaveCSS('border-top-color', 'rgba(43, 31, 51, 0.66)');
    await expect(checkbox).toHaveCSS('background-clip', 'padding-box');
  };

  await expectReadableComponents('light');
  await page.getByRole('switch', { name: 'Light mode' }).click();
  await page.getByRole('button', { name: 'Prism' }).click();
  await expectReadableComponents('prism');
});

test('uses the approved card, field and action styles in each specimen theme', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui');
  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible({ timeout: 60_000 });

  const expectTheme = async (theme: 'dark' | 'light' | 'prism') => {
    const specimen = (component: string) => page.getByTestId(`specimen-${component}-${theme}`);
    const row = specimen('glass-row').locator('.ogm-glass-row').first();
    const card = specimen('glass-pane').locator('.ogm-pane-card');
    const input = specimen('glass-field').getByPlaceholder('Your name');
    const select = specimen('glass-select').locator('.ogm-glass-select');
    const note = specimen('glass-note-field').locator('.ogm-glass-note-field');
    const button = specimen('glass-button').getByRole('button', { name: 'Play', exact: true });
    const orb = specimen('glass-orb').getByRole('button', { name: 'Add', exact: true });
    const dark = theme === 'dark';
    const fieldFill = dark ? 'rgba(15, 14, 22, 0.45)' : 'rgba(255, 255, 255, 0.5)';
    const shadow = dark ? /0px 12px 30px -10px/ : /0px 12px 28px -8px/;

    await expect(row).toHaveCSS('background-color', 'rgba(14, 13, 20, 0.3)');
    await expect(card).toHaveCSS('background-color', 'rgba(14, 13, 20, 0.3)');
    await expect(card).toHaveCSS('color', dark ? 'rgb(242, 234, 214)' : 'rgb(26, 17, 32)');
    for (const field of [input, select, note]) await expect(field).toHaveCSS('background-color', fieldFill);
    await expect(button).toHaveCSS('box-shadow', shadow);
    await expect(orb).toHaveCSS('box-shadow', shadow);

    const selectRing = await select.evaluate((element) => getComputedStyle(element, '::after').backgroundImage);
    const noteRing = await note.evaluate((element) => getComputedStyle(element, '::before').backgroundImage);
    if (dark) {
      expect(selectRing).toContain('linear-gradient');
      expect(noteRing).toContain('linear-gradient');
    } else {
      await expect(input).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
      await expect(input).toHaveCSS('box-shadow', 'none');
      await expect(select).toHaveCSS('box-shadow', 'none');
      expect(selectRing).toBe('none');
      expect(noteRing).toBe('none');
    }
  };

  await expectTheme('dark');
  await expectTheme('light');
  await page.getByRole('switch', { name: 'Light mode' }).click();
  await page.getByRole('button', { name: 'Prism' }).click();
  await expectTheme('prism');
});

test('keeps the catalogue navigation legible and dialog specimens in their own themes', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui');

  const nav = page.getByRole('navigation', { name: 'Collections' });
  const expectDialogTheme = async (theme: 'light' | 'dark') => {
    await page.getByTestId(`specimen-glass-dialog-${theme}`).getByRole('button', { name: 'Open dialog' }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave game?' });
    await expect(page.locator('.ogm-glass-scrim').filter({ has: dialog })).toHaveAttribute('data-ogm-theme', theme);
    await expect(dialog).toHaveCSS('color', theme === 'dark' ? 'rgb(242, 234, 214)' : 'rgb(43, 31, 51)');
    await dialog.getByRole('button', { name: 'Stay' }).click();
    await expect(dialog).toHaveCount(0);
  };

  await expect(nav).toHaveCSS('background-color', 'rgba(30, 27, 40, 0.88)');
  await expectDialogTheme('light');
  await page.getByRole('switch', { name: 'Light mode' }).click();
  await expect(nav).toHaveCSS('background-color', 'rgba(255, 249, 244, 0.9)');
  await page.getByRole('button', { name: 'Prism' }).click();
  await expect(nav).toHaveCSS('background-color', 'rgba(249, 241, 255, 0.9)');
  await expectDialogTheme('dark');
});

test('paints the Prism loading surface before the app bundle runs', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ogm.theme', 'prism'));
  await page.route('**/assets/index-*.js', (route) => route.abort());
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-ogm-theme', 'prism');
  await expect(page.locator('#initial-title-poster')).toHaveCSS('background-color', 'rgb(201, 163, 242)');
  await expect(page.locator('#initial-title-poster img')).toHaveCSS('visibility', 'hidden');
});

test('uses the shared rim on tinted cards as well as ordinary cards', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installMe(page, 'admin');
  await page.goto('/admin/ui#cards');
  await expect(page.getByRole('heading', { name: 'UI library' })).toBeVisible({ timeout: 60_000 });

  const cards = page.getByTestId('specimen-glass-pane-dark');
  const plain = cards.locator('.ogm-glass-pane').first();
  const tinted = cards.locator('.ogm-glass-pane.ogm-tint');
  await expect(tinted).toBeVisible();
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

  await expect(page).toHaveURL(/\/all$/, { timeout: 60_000 });
});
