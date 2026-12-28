import { launch } from '@ogm/gm-verify';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { tapChatButton } from '../src/qa-chat-surfaces.js';

let browser: Awaited<ReturnType<typeof launch>>;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser.close();
});

// A Send that appears as a small button off to the side and grows into its place, as the composer's does after typing.
it('taps a button that is still moving and growing where it comes to rest', async () => {
  const page = await (await browser.newContext({ hasTouch: true, viewport: { width: 400, height: 300 } })).newPage();
  await page.setContent(`<style>
  @keyframes enter { from { right: 280px; width: 8px; } }
  button { position: absolute; right: 20px; top: 100px; width: 60px; height: 60px; animation: enter 1500ms linear; }
</style>
<button hidden onclick="window.sent = true">Send</button>`);
  // A busy machine: the tap arrives a moment after the button was measured.
  const tap = page.touchscreen.tap.bind(page.touchscreen);
  page.touchscreen.tap = async (x, y) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await tap(x, y);
  };
  await page.locator('button').evaluate((button: HTMLButtonElement) => (button.hidden = false));
  await tapChatButton(page, page.getByRole('button', { name: 'Send' }));
  expect(await page.evaluate(() => (window as { sent?: boolean }).sent)).toBe(true);
}, 30_000);
