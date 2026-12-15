import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });
test.setTimeout(180_000);

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`cold loading holds neutral until the artwork arrives at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as Window & { firstLoadingClasses?: string[] }).firstLoadingClasses = seen;
      new MutationObserver(() => {
        const layer = document.querySelector('.game-loading-layer');
        if (layer && seen.length === 0) seen.push(layer.className);
      }).observe(document, { childList: true, subtree: true });
    });
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    let releaseDesign!: () => void;
    const designHeld = new Promise<void>((resolve) => {
      releaseDesign = resolve;
    });
    await page.route('**/api/v1/games/game/branches/main/design', async (route) => {
      await designHeld;
      await route.fallback();
    });
    await page.route('**/api/v1/games/game', (route) =>
      route.fulfill({
        json: {
          id: 'game',
          ownerId: 'u1',
          title: 'Goblin Cellar',
          canEdit: true,
          loadingUrls: {
            portrait: '/api/v1/artifacts/media/d/game/build/media/cold-portrait.png',
            landscape: '/api/v1/artifacts/media/d/game/build/media/cold-landscape.png',
          },
        },
      }),
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/media/cold-*.png?loadingPreview=1', async (route) => {
      await held;
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>',
      });
    });
    await page.goto('/g/game?test', { waitUntil: 'domcontentloaded' });
    const layer = page.locator('.game-loading-layer');
    await expect(layer).toHaveClass(/is-neutral/);
    expect(
      await page.evaluate(() => (window as Window & { firstLoadingClasses?: string[] }).firstLoadingClasses),
    ).toEqual([expect.stringContaining('is-neutral')]);
    const cdp = await page.context().newCDPSession(page);
    const capture = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(testInfo.outputPath('first-loading-frame.png'), Buffer.from(capture.data, 'base64'));
    await expect(layer.locator('.game-loading-glass')).toHaveCSS('opacity', '0');
    await expect(layer.locator('.game-loading-cover')).toHaveCSS('opacity', '0');
    release();
    await expect(layer).not.toHaveClass(/is-neutral/);
    await expect(layer.locator('.game-loading-art img')).toHaveJSProperty('naturalWidth', 100);
    await artifactShot(page, { path: testInfo.outputPath('art-loaded.png') });
    releaseDesign();
  });
}
