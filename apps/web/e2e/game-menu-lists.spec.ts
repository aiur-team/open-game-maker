import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';
import { installMenuData } from './support/game-menu-data';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/*
 * The two rows that share a line, and the last row (Kevin, 2026-12-22, #3827). The game goes on running under its own
 * pages, and there the button still opens the menu of the page.
 */
for (const [mode, path, half, last] of [
  ['loading', '/g/game?test', 'Join', 'Sign out'],
  ['play', '/g/game?test', 'Join', 'Invite'],
  ['edit', '/g/game?mode=edit&test', 'Share this moment', 'Sign out'],
  ['versions', '/g/game/versions?test', 'Join', 'Sign out'],
] as const) {
  test(`More opens downward and shows every row in ${mode}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each viewport itself');
    test.setTimeout(120_000);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await installFrameAssetApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    if (mode === 'loading') await page.route('**/api/v1/artifacts/bytes/**', () => {});
    await page.goto(path);
    if (mode === 'play' || mode === 'versions')
      await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const panel = page.locator('.mf-panel:visible');
    const hidden = () =>
      panel.locator('.mf-body').evaluate((body) => Math.max(0, body.scrollHeight - body.clientHeight));
    /* Only a panel at rest has its real place: the last of its opening moves it by less than a pixel. */
    const atRest = () =>
      panel.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [820, 1180],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      /* The panel centres itself once it has opened or the screen has turned. */
      const offCentre = () =>
        panel.evaluate((element) => {
          const { top, height: tall } = element.getBoundingClientRect();
          return Math.abs(top - Math.max(10, (window.innerHeight - tall) / 2));
        });
      await expect.poll(offCentre).toBeLessThanOrEqual(1);
      await atRest();
      const root = (await panel.boundingBox())!;
      await panel.getByRole('button', { name: 'More' }).click();
      await atRest();
      const more = (await panel.boundingBox())!;
      await artifactShot(page, { path: testInfo.outputPath(`more-${mode}-${width}x${height}.png`), timeout: 400_000 });
      const bottom = more.y + more.height;
      expect(bottom).toBeLessThanOrEqual(height - 10);
      expect(more.y).toBeGreaterThanOrEqual(10);
      expect(more.height).toBeGreaterThanOrEqual(root.height);
      const [left, invite] = [
        (await panel.getByRole('button', { name: half }).boundingBox())!,
        (await panel.getByRole('button', { name: 'Invite' }).boundingBox())!,
      ];
      expect(invite.y).toBe(left.y);
      expect(invite.x).toBeGreaterThan(left.x + left.width);
      expect(Math.abs(invite.width - left.width)).toBeLessThanOrEqual(1);
      expect(invite.width).toBeGreaterThan(more.width / 3);
      await expect(panel.locator('.mf-body').getByRole('button').last()).toHaveText(last);
      if (height > 500) expect(await hidden()).toBe(0);
      else if ((await hidden()) > 0) expect(more.height).toBe(height - 20);
      /* The top edge moves only when the list would not fit below it. */
      if (Math.abs(more.y - root.y) > 1) expect(bottom).toBe(height - 10);
      await panel.getByRole('button', { name: 'Back' }).click();
    }
  });
}
