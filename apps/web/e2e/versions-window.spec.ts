import { expect, test, type Page } from '@playwright/test';

import { artifactShot } from './support/artifact-shot';
import { installPad, pressPad } from './support/test-pad';
import { openVersions } from './support/versions-window';

// #3956: on the games list Versions is a window over the screen, the editor menu's own (Versions*.dc.html).
test.use({ reducedMotion: 'reduce' });

// Which face button is Back follows the pad's maker; Select is Back on every pad.
const pressControllerBack = (page: Page) => pressPad(page, 8);

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'phone-sideways', width: 844, height: 390 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  for (const who of ['maker', 'player'] as const) {
    test(`opens Versions as a window for the ${who} on ${viewport.name}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the test sets its own sizes');
      await page.setViewportSize(viewport);
      await installPad(page);
      const tile = await openVersions(page, who);
      const window_ = page.getByRole('dialog', { name: 'Versions' });
      const back = window_.getByRole('button', { name: 'Back', exact: true });
      const scroll = () =>
        page.evaluate(() => [window.scrollY, document.querySelector('.games-spotlight-copy')!.scrollTop]);
      const closed = async () => {
        await expect(window_).toHaveCount(0);
        await expect(tile).toBeFocused();
        await expect(page.locator('#root')).not.toHaveAttribute('inert');
      };
      const before = await scroll();

      await tile.click();
      await expect(back).toBeFocused();
      const panel = (await window_.locator('.mf-panel').boundingBox())!;
      expect(panel.width).toBeCloseTo(Math.min(viewport.height <= 500 ? 560 : 380, viewport.width - 20), 0);
      expect(panel.height).toBeCloseTo(Math.min(492, viewport.height - 20), 0);
      expect(panel.x + panel.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(panel.y + panel.height / 2).toBeCloseTo(viewport.height / 2, 0);
      await artifactShot(page, { path: testInfo.outputPath(`versions-${who}-${viewport.name}.png`), scale: 'css' });

      // The page behind neither scrolls nor takes a tap or a key.
      await page.mouse.move(5, 5);
      await page.mouse.wheel(0, 600);
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
      await page.mouse.wheel(0, 600);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(await scroll()).toEqual(before);
      for (const key of ['ArrowDown', 'ArrowRight', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'End']) {
        await page.keyboard.press(key);
        expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.mf-versions-shade')))).toBe(true);
      }
      expect(page.url()).toContain('spotlight=g_1');

      await back.click();
      await closed();
      await tile.click();
      await page.keyboard.press('Escape');
      await closed();
      await tile.click();
      await expect(back).toBeFocused();
      await pressControllerBack(page);
      await closed();
      // A tap beside the window closes it and reaches nothing behind.
      await tile.click();
      await page.mouse.click(5, viewport.height - 5);
      await closed();
      expect(page.url()).toContain('spotlight=g_1');

      await tile.click();
      if (who === 'player') {
        await expect(window_.getByRole('link', { name: 'Play Boss arena' })).toBeVisible();
        return;
      }
      const press = async (row: RegExp, action: RegExp) => {
        const fold = window_.getByRole('button', { name: row });
        if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
        await window_.getByRole('button', { name: action }).click();
      };
      // Each step stands in the same window, and every way back leads to the list first.
      const stepsBack = [() => back.click(), () => page.keyboard.press('Escape'), () => pressControllerBack(page)];
      for (const [row, action, step] of [
        [/^Main/, /^Publish/, 'Publish v3.0.0'],
        [/^v1\.0\.0/, /^Roll back/, 'Back to v1.0.0'],
      ] as const)
        for (const goBack of stepsBack) {
          await press(row, action);
          await expect(window_.getByRole('heading', { name: step })).toBeVisible();
          await expect(back).toBeFocused();
          expect((await window_.locator('.mf-panel').boundingBox())!).toEqual(panel);
          await goBack();
          await expect(window_.getByRole('heading', { name: 'Versions' })).toBeVisible();
          await expect(window_.getByRole('button', { name: action })).toBeFocused();
        }
      // A question stands above the window.
      await press(/^Main/, /^New version/);
      const asked = page.getByRole('dialog', { name: /New version/ });
      await expect(asked).toBeVisible();
      expect(
        await asked.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        }),
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(asked).toHaveCount(0);
      await expect(window_).toBeVisible();
    });
  }
}
