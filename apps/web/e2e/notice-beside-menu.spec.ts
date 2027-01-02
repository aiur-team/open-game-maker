import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

/* Issue 5010: a notice at the top of a game never lies under the Menu button, and its whole text can be read. */
test.use({ serviceWorkers: 'block' });

for (const [width, height, safeTop, safeRight] of [
  [390, 844, 0, 0],
  [390, 844, 59, 0],
  [320, 568, 0, 0],
  [844, 390, 0, 59],
] as const) {
  test(`a notice stays beside Menu, ${width}x${height}, safe ${safeTop}/${safeRight}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'desktop', 'a phone');
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await page.setViewportSize({ width, height });
    await page.goto('/g/game?test');
    const menu = page.locator('.studio-menu-control[data-play-view]').getByRole('button', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await page.evaluate(
      ([top, right]) => {
        document.documentElement.style.setProperty('--safe-t', `${top}px`);
        document.documentElement.style.setProperty('--safe-r', `${right}px`);
        /* As `GlassToast` draws it: a failed restore is hard to bring about here. */
        const notice = document.createElement('div');
        notice.className = 'ogm-glass ogm-glass-toast';
        notice.innerHTML = '<span class="ogm-toast-text">Could not restore save; saving is off</span>';
        document.querySelector('.notify-stack')!.append(notice);
      },
      [safeTop, safeRight],
    );
    const text = page.locator('.notify-stack .ogm-toast-text').last();
    const [notice, button] = await Promise.all([text.locator('..').boundingBox(), menu.boundingBox()]);
    expect(notice!.x).toBeGreaterThanOrEqual(0);
    expect(notice!.x + notice!.width).toBeLessThan(button!.x);
    expect(await text.evaluate((line) => line.scrollWidth <= line.clientWidth + 1)).toBe(true);
  });
}
