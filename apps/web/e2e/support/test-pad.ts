import type { Page } from '@playwright/test';

type TestPad = { buttons: { pressed: boolean; touched: boolean; value: number }[] };

/** A stand-in controller the app reads like a real one. Only the app's page sees it, never a game's frame. */
export async function installPad(page: Page) {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const pad = {
      id: 'standard test pad',
      index: 0,
      connected: true,
      mapping: 'standard',
      timestamp: 1,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.assign(window, { ogmTestPad: pad });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  });
}

/** One tap of a button, let go as soon as the app has handled it: a slow runner never turns it into a held one. */
export async function pressPad(page: Page, index: number) {
  await page.evaluate(async (index) => {
    const pad = (window as unknown as { ogmTestPad: TestPad }).ogmTestPad;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        pad.buttons[index] = { pressed: false, touched: false, value: 0 };
        window.removeEventListener('keydown', onKeyDown, true);
        reject(new Error(`the app did not hear controller button ${index}`));
      }, 10_000);
      const onKeyDown = (event: KeyboardEvent) => {
        if (!('ogmGamepad' in event)) return;
        window.removeEventListener('keydown', onKeyDown, true);
        clearTimeout(timer);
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
