import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block' });

type TestPad = { buttons: { pressed: boolean; touched: boolean; value: number }[] };

async function installPad(page: Page) {
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
  await page.addInitScript(() => {
    const pad = {
      id: 'standard test pad',
      index: 0,
      connected: true,
      mapping: 'standard',
      timestamp: 1,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.assign(window, { handheldTestPad: pad });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  });
}

async function pressPad(page: Page, index: number) {
  await page.evaluate(async (index) => {
    const pad = (window as unknown as { handheldTestPad: TestPad }).handheldTestPad;
    await new Promise<void>((resolve) => {
      const onKeyDown = (event: KeyboardEvent) => {
        if (!('ogmGamepad' in event)) return;
        window.removeEventListener('keydown', onKeyDown, true);
        // Let the app finish handling the press before releasing it in the same browser task.
        queueMicrotask(() => {
          pad.buttons[index] = { pressed: false, touched: false, value: 0 };
          resolve();
        });
      };
      window.addEventListener('keydown', onKeyDown, true);
      pad.buttons[index] = { pressed: true, touched: true, value: 1 };
    });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, index);
}

async function localOnly(page: Page) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.fallback() : route.abort();
  });
}

for (const size of [
  { width: 640, height: 480 },
  { width: 752, height: 560 },
]) {
  test(`sign-in keyboard works with keyboard and gamepad at ${size.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await installPad(page);
    await installAuthRoutes(page);
    await localOnly(page);
    await page.goto('/signin?next=%2Fall');
    const email = page.getByRole('textbox', { name: 'Email' });
    await email.fill('a@example.com');
    await email.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Send sign-in link' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(email).toBeFocused();

    await pressPad(page, 0);
    const keyboard = page.getByRole('dialog', { name: 'Keyboard' });
    await expect(keyboard).toBeVisible();
    await expect(keyboard.getByRole('button', { name: '1', exact: true })).toBeFocused();
    // A slow Playwright response must not stretch a tap past the app's 400ms repeat threshold.
    const slowPage = new Proxy(page, {
      get(target, property, receiver) {
        if (property !== 'evaluate') return Reflect.get(target, property, receiver);
        return async (...args: Parameters<Page['evaluate']>) => {
          const result = await target.evaluate(...args);
          await new Promise((resolve) => setTimeout(resolve, 600));
          return result;
        };
      },
    });
    await pressPad(slowPage, 15);
    await expect(keyboard.getByRole('button', { name: '2', exact: true })).toBeFocused();
    await pressPad(page, 0);
    await page.keyboard.press('ArrowDown');
    const focused = keyboard.locator(':focus');
    await expect(focused).not.toHaveText('2');
    await page.keyboard.press('Enter');
    // eslint-disable-next-line no-restricted-properties
    const evidenceDir = process.env.OGM_HANDHELD_EVIDENCE_DIR;
    const image = await page.screenshot(evidenceDir ? { path: `${evidenceDir}/keyboard-${size.width}.png` } : {});
    await testInfo.attach(`keyboard-${size.width}`, { body: image, contentType: 'image/png' });
    const box = await keyboard.boundingBox();
    expect(
      box && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height,
    ).toBe(true);
    await pressPad(page, 9);
    await expect(keyboard).toHaveCount(0);
    await expect(email).toHaveValue(/^a@example\.com2[a-z]$/);
    await expect(email).toBeFocused();
  });

  test(`existing library controls accept pad focus at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await installPad(page);
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    await localOnly(page);
    await page.goto('/all?test&games=3');
    const tile = page.locator('.game-tile').first();
    await expect(tile).toBeFocused();
    await pressPad(page, 0);
    const close = page.getByRole('button', { name: 'Close game' });
    await expect(close).toBeFocused();
    await pressPad(page, 13);
    await expect(close).not.toBeFocused();
    await expect(page.locator('.games-spotlight :focus')).toHaveCount(1);
    await expect(page.locator('button:focus, a:focus')).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(close).toBeFocused();
    await pressPad(page, 1);
    await expect(tile).toBeFocused();
    const playable = page.locator('.game-tile[aria-label^="Goblin Cellar"]');
    await playable.focus();
    await pressPad(page, 0);
    const cog = page.getByRole('button', { name: 'Goblin Cellar settings' });
    await cog.focus({ timeout: 5000 });
    await pressPad(page, 0);
    const download = page.getByRole('button', { name: 'Download' });
    await download.focus({ timeout: 5000 });
    await pressPad(page, 0);
    const picker = page.getByRole('dialog', { name: 'Play on a handheld' });
    await expect(picker).toBeVisible();
    await pressPad(page, 1);
    await expect(picker).toHaveCount(0);
    await expect(download).toBeFocused();
  });
}
