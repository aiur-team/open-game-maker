import { expect, test } from '@playwright/test';

import { openShell } from './support/editor-shell';
import { installMenuData } from './support/game-menu-data';

/* #3818: in the editor, More holds the app's own rows only; the tools and the game's settings are around the game. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

for (const [width, height] of [
  [390, 844],
  [844, 390],
  [1440, 900],
] as const)
  test(`More has only the app's rows at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openShell(page, 'Goblin Cellar', { routes: installMenuData });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.locator('.mf-panel:visible');
    await menu.getByRole('button', { name: 'More' }).click();
    const more = menu.locator('.mf-more');
    await expect(more.getByRole('button', { name: 'Invite' })).toBeVisible();
    const rows = await more
      .locator('button:visible, a:visible, input:visible, select:visible')
      .evaluateAll((all) => all.map((row) => row.getAttribute('aria-label') ?? row.textContent?.trim()));
    /* Kevin, 2026-12-22: "remove catalogue, reousrces, combine invite + share on same row". */
    expect(rows).toEqual(['Share this moment', 'Invite', 'Settings', 'Sign out']);
  });
