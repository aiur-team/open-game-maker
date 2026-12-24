import { expect, test } from '@playwright/test';

import { gameState, openKeyboardGame } from './support/keyboard-game';

/* On a touchscreen the focus stays where it is (#3978): it would bring up the keyboard, or scroll. */
test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => !isMobile, 'a computer: play-keyboard.spec.ts');

test('nothing moves on a phone, and its first touch still plays', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  /* Long enough for the focus to move, if anything moves it. */
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => [document.activeElement === document.body, scrollX, scrollY])).toEqual([true, 0, 0]);
  expect(await frame.evaluate(() => [document.activeElement === document.body, document.hasFocus()])).toEqual([
    true,
    false,
  ]);
  await frame.getByRole('button', { name: 'Play' }).tap();
  await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
  /* The phone's own button for the game's one action: a tap on the canvas is not an input of this game. */
  await page.getByRole('button', { name: 'Go', exact: true }).tap();
  await expect.poll(async () => (await gameState(frame))!.count).toBeGreaterThan(0);
});
