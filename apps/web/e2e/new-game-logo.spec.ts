import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

async function prepare(page: Page, context: BrowserContext, viewport: { width: number; height: number }) {
  await context.route('**/*', (route) => {
    const hostname = new URL(route.request().url()).hostname;
    return hostname === '127.0.0.1' || hostname === 'localhost' ? route.fallback() : route.abort();
  });
  await page.setViewportSize(viewport);
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  await installNewRoutes(page);
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`explains a logo limit and retries at ${viewport.width}x${viewport.height}`, async ({ page, context }) => {
    await prepare(page, context, viewport);
    let requests = 0;
    await page.route('**/api/v1/new-game/logos', (route) => {
      requests += 1;
      return route.fulfill({
        json:
          requests === 1
            ? { id: 'limited', status: 'failed', reason: 'hourly_limit', options: [] }
            : {
                id: `ready-${requests}`,
                status: 'ready',
                options: [{ index: 0, url: '/e2e/logo-0.svg', meta: { aiGenerated: true, source: 'browser fixture' } }],
              },
      });
    });
    await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
    const composer = page.locator('[data-part="logo-chat"] aiur-composer');
    // Kevin, 2026-12-20: the app's standard chat composer: text, attach image, mic and the up-arrow send.
    await expect(composer.getByRole('button', { name: 'Add assets' })).toBeVisible({ timeout: 15_000 });
    await expect(composer.locator('[part="mic"]')).toBeVisible();
    await expect(composer.locator('[part="voice"]')).toBeHidden();
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('A lantern');
    await composer.locator('[part="send"]').click();
    // One plain line and a retry, keeping the message.
    await expect(page.getByText(/hourly image limit/i)).toBeVisible();
    await expect(page.getByText('A lantern', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('button', { name: 'Logo 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(requests).toBe(2);
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('Make it gold');
    await composer.locator('[part="send"]').click();
    await expect.poll(() => requests).toBe(3);
  });

  test(`shows the logo working and allows Skip at ${viewport.width}x${viewport.height}`, async ({ page, context }) => {
    await prepare(page, context, viewport);
    const pending = { id: 'waiting', status: 'pending', options: [] };
    await page.route('**/api/v1/new-game/logos', (route) => route.fulfill({ json: pending }));
    await page.route('**/api/v1/new-game/logos/waiting', (route) => route.fulfill({ json: pending }));
    await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
    const composer = page.locator('[data-part="logo-chat"] aiur-composer');
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('A lantern', { timeout: 15_000 });
    await composer.locator('[part="send"]').click();
    // Kevin, 2026-12-20: no wait estimate; the agent answers with a working animation.
    await expect(page.getByRole('status', { name: 'Making the logo' })).toBeVisible();
    await expect(page.getByText(/minutes/i)).toHaveCount(0);
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Background', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(page.getByRole('img', { name: 'Step 10 of 10' })).toBeVisible();
  });

  test(`keeps the tagged-asset send hidden at ${viewport.width}x${viewport.height}`, async ({ page, context }) => {
    await prepare(page, context, viewport);
    await page.route('**/api/catalog/browser', (route) =>
      route.fulfill({
        json: {
          trail: [],
          categories: [],
          packs: { knight: 1 },
          nextCursor: null,
          assets: [
            {
              id: 'e2e:knight',
              title: 'Knight',
              kind: 'sprite',
              pack: { id: 'knight', title: 'Knight' },
              license: 'CC0',
              rights: { uses: ['in-game'], attribution: null },
              previews: {},
              usedIn: [],
            },
          ],
        },
      }),
    );
    await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add assets' }).click({ timeout: 15_000 });
    const drawer = page.getByRole('dialog', { name: 'Add assets' });
    await drawer.getByRole('checkbox', { name: 'Select Knight', exact: true }).click();
    await drawer.getByRole('button', { name: 'Attach to chat' }).click();
    const composer = page.locator('[data-part="logo-chat"] aiur-composer');
    await expect(composer.getByRole('button', { name: 'Remove Knight' })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Send tagged assets' })).toBeHidden();
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('Make it gold');
    await expect(composer.locator('[part="send"]')).toBeVisible();
  });
}
