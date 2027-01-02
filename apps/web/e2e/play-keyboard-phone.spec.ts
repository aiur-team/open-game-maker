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

/* A tablet with a keyboard (#5315): its main pointer is the finger, so only a key press tells that there are keys. */
for (const keys of ['canvas', 'window'] as const)
  test(`the first key on a touchscreen counts in a game that listens on its ${keys}`, async ({ page }) => {
    const frame = await openKeyboardGame(page, { keys });
    const count = async () => (await gameState(frame))!.count;
    await frame.getByRole('button', { name: 'Play' }).tap();
    await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
    await frame.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    // Held from the first press on, as somebody walks.
    await page.keyboard.down('KeyW');
    await expect.poll(count).toBeGreaterThan(keys === 'canvas' ? 2 : 0);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(300);
    const before = await count();
    await page.waitForTimeout(300);
    expect(await count()).toBe(before);
    await page.keyboard.press('KeyW');
    await expect.poll(count).toBeGreaterThan(before);
    if (keys === 'window') return;
    const walked = await count();
    await page.getByRole('button', { name: 'Go', exact: true }).tap();
    await expect.poll(count).toBeGreaterThan(walked);
  });

test('a key on a touchscreen stays with a field and a menu of the page', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  await frame.getByRole('button', { name: 'Play' }).tap();
  await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
  await page.evaluate(() => document.body.appendChild(document.createElement('textarea')).focus());
  await page.keyboard.press('KeyW');
  await expect(page.locator('body > textarea')).toHaveValue('w');
  await page.evaluate(() => {
    document.querySelector('body > textarea')!.remove();
    const sheet = Object.assign(document.createElement('div'), { textContent: 'A sheet' });
    sheet.setAttribute('role', 'dialog');
    document.body.append(sheet);
  });
  await page.keyboard.press('KeyW');
  await page.waitForTimeout(300);
  expect((await gameState(frame))!.count).toBe(0);
  await expect(page.locator('.game-frame iframe')).not.toBeFocused();
});

test('a quick tap on a key while the game is busy does not stay held', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  const count = async () => (await gameState(frame))!.count;
  await frame.getByRole('button', { name: 'Play' }).tap();
  await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
  await frame.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const before = await count();
  // A long frame, such as a level that loads.
  await frame.evaluate(() => {
    setTimeout(() => {
      const end = performance.now() + 500;
      while (performance.now() < end);
    }, 50);
  });
  await page.waitForTimeout(150);
  await page.keyboard.press('KeyW', { delay: 50 });
  await expect.poll(count).toBeGreaterThan(before);
  await page.waitForTimeout(300);
  const after = await count();
  await page.waitForTimeout(500);
  expect(await count()).toBe(after);
});
