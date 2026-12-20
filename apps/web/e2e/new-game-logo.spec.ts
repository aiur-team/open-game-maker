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
                id: 'ready',
                status: 'ready',
                options: [0, 1].map((index) => ({
                  index,
                  url: `/e2e/logo-${index}.svg`,
                  meta: { aiGenerated: true, source: 'browser fixture' },
                })),
              },
      });
    });
    await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/hourly logo limit/i)).toBeVisible({ timeout: 15_000 });
    const composer = page.locator('aiur-composer');
    // Kevin, 2026-12-19: a form, not a chat: + and the mic stay; two-way voice and the send arrow go.
    await expect(composer.getByRole('button', { name: 'Add assets' })).toBeVisible();
    await expect(composer.locator('[part="mic"]')).toBeVisible();
    await expect(composer.locator('[part="voice"]')).toBeHidden();
    await expect(composer.locator('[part="send"]')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('button', { name: 'Logo option 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(requests).toBe(2);
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('Make it gold');
    await expect(composer.locator('[part="send"]')).toBeHidden();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect.poll(() => requests).toBe(3);
  });

  test(`explains the logo wait and allows Skip at ${viewport.width}x${viewport.height}`, async ({ page, context }) => {
    await prepare(page, context, viewport);
    const pending = { id: 'waiting', status: 'pending', options: [] };
    await page.route('**/api/v1/new-game/logos', (route) => route.fulfill({ json: pending }));
    await page.route('**/api/v1/new-game/logos/waiting', (route) => route.fulfill({ json: pending }));
    await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
    // Kevin, 2026-12-20: no wait estimate, a loading animation where the options will appear.
    const options = page.getByRole('group', { name: 'Generated logos' });
    await expect(options.locator('.ogm-logo-loading')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.getByText(/minutes/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await expect(page.getByRole('img', { name: 'Step 11 of 11' })).toBeVisible();
  });

  test(`shows no send arrow when an asset is tagged at ${viewport.width}x${viewport.height}`, async ({
    page,
    context,
  }) => {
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
    await drawer.getByRole('button', { name: 'Knight', exact: true }).click();
    await drawer.getByRole('button', { name: 'Attach to chat' }).click();
    const composer = page.locator('aiur-composer');
    await expect(composer.getByRole('button', { name: 'Remove Knight' })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Send tagged assets' })).toBeHidden();
    await expect(composer.locator('[part="send"]')).toBeHidden();
    await composer.getByRole('textbox', { name: 'Describe your logo' }).fill('Make it gold');
    await expect(composer.locator('[part="send"]')).toBeHidden();
  });
}
