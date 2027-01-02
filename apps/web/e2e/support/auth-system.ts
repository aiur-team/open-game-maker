import { expect, test as base, type Page } from '@playwright/test';

import { startBrowserSystem } from '../../../../services/api/test/browser-system-harness';
import { bridgeOrigin } from './visibility';

export type System = Awaited<ReturnType<typeof startBrowserSystem>>;

export async function forwardSystemApi(page: Page, baseURL: string, system: System) {
  const origin = new URL(baseURL);
  const isWebKit = page.context().browser()?.browserType().name() === 'webkit';
  // Forward browser requests to the local API; no auth or API response is stubbed.
  await page.route(/\/(auth|api)\//, async (route) => {
    const incoming = new URL(route.request().url());
    if (!/^\/(auth|api)\//.test(incoming.pathname) || incoming.origin !== origin.origin) return route.continue();
    const target = new URL(incoming.pathname + incoming.search, system.origin);
    target.hostname = origin.hostname;
    // A live event stream must not be buffered by route.fetch.
    if (
      incoming.pathname === '/api/v1/notifications/stream' ||
      // WebKit takes a request sent on to another port for one to another site and keeps the answer from the page, so
      // there an answer that ends goes through route.fetch. Its live streams stay cut off.
      (route.request().method() === 'GET' &&
        ((incoming.pathname === '/auth/get-session' && !isWebKit) ||
          /\/jobs\/[^/]+\/chat$/.test(incoming.pathname) ||
          (/\/transactions$/.test(incoming.pathname) && !(isWebKit && incoming.searchParams.get('format') === 'json'))))
    ) {
      return route.continue({ url: target.href });
    }
    try {
      const response = await route.fetch({ url: target.href, maxRedirects: 0, maxRetries: 2 });
      const next = response.headers().location;
      // Nor does WebKit follow a redirect it is handed, such as the sign-in link's. The cookies are set by then.
      if (isWebKit && next && route.request().isNavigationRequest())
        await route.fulfill({
          contentType: 'text/html',
          body: `<script>location.replace(${JSON.stringify(next)})</script>`,
        });
      else await route.fulfill({ response });
    } catch {
      // Let the browser observe a failed request, including navigation-cancelled background reads.
      if (!page.isClosed()) await route.abort('failed').catch(() => undefined);
    }
  });
}

export const test = base.extend<{ system: System }>({
  system: async ({ page, baseURL }, use) => {
    if (!baseURL) throw new Error('browser base URL is required');
    // A prepared copy avoids compiling the same template per viewport on loaded test hosts.
    // eslint-disable-next-line no-restricted-properties -- optional test-only fixture path.
    const system = await startBrowserSystem(baseURL, process.env.OGM_TEST_TEMPLATE_DIST, bridgeOrigin);
    try {
      await forwardSystemApi(page, baseURL, system);
      await use(system);
    } finally {
      try {
        if (!page.isClosed()) await page.close();
      } finally {
        await system.close();
      }
    }
  },
});

export async function signIn(page: Page, system: System, email = 'player@example.test', name = 'Test player') {
  const sentBefore = system.outbox().length;
  await page.goto('/all', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/signin/, { timeout: 30_000 });
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send sign-in link' }).tap();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  expect(system.outbox()).toHaveLength(sentBefore + 1);
  const link = system.outbox()[sentBefore]?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error('local outbox has no magic link');
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  const offer = page.getByRole('button', { name: 'Not now' });
  await expect(offer).toBeVisible({ timeout: 30_000 });
  await offer.tap();
  await expect(page).toHaveURL(/\/all/);
  await completeNameSetup(page, name);
}

export async function completeNameSetup(page: Page, name = 'Test player') {
  const account = await page.evaluate(() => fetch('/api/v1/me').then((response) => response.json()));
  if (account.nameSetupRequired) {
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(page.getByRole('heading', { name: 'Your name' })).toHaveCount(0);
  }
}
