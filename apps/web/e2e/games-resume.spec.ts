import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { setHidden } from './support/visibility';

test.use({ reducedMotion: 'reduce', serviceWorkers: 'block' });
test.setTimeout(180_000);

for (const viewport of [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
]) {
  test(`keeps the selected game on resume at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'WebKit exercises both viewport sizes');
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
    );
    await page.goto('/all?test&spotlight=g_1');
    await page.evaluate(() => {
      document.documentElement.dataset.resumeTestDocument = 'initial';
    });
    const selected = page.locator('[data-spotlight-game-id="g_1"] .games-spotlight');
    await expect(selected).toBeVisible({ timeout: 30_000 });
    await page.route('**/?ogm-version=1', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<script type="module" src="/assets/index-new-deploy.js"></script>',
      }),
    );
    await page.route('**/api/v1/games', (route) => route.abort('failed'));
    for (const backgroundMs of [30_000, 300_000]) {
      await setHidden(page, true);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
      await page.evaluate((elapsed) => {
        const original = Date.now.bind(Date);
        Date.now = () => original() + elapsed;
      }, backgroundMs);
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
      const versionCheck =
        backgroundMs === 300_000 ? page.waitForResponse('**/?ogm-version=1', { timeout: 30_000 }) : undefined;
      const refresh = page.waitForRequest('**/api/v1/games', { timeout: 30_000 });
      const elapsed = await page.evaluate(async () => {
        const started = performance.now();
        Reflect.deleteProperty(document, 'visibilityState');
        Reflect.deleteProperty(document, 'hidden');
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const selected = document.querySelector('[data-spotlight-game-id="g_1"] .games-spotlight');
        return selected && selected.getBoundingClientRect().height > 0 ? performance.now() - started : null;
      });
      await refresh;
      await expect(selected).toBeVisible({ timeout: 10_000 });
      expect(elapsed).not.toBeNull();
      expect(elapsed!).toBeLessThan(1_000);
      if (versionCheck) {
        await versionCheck;
        await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
        expect(await page.evaluate(() => document.documentElement.dataset.resumeTestDocument)).toBe('initial');
        await expect(selected).toBeVisible();
      }
    }
  });
}
