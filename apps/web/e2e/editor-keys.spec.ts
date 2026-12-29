import { expect, test } from '@playwright/test';

import { arenaGame, card, cell, creator, middle, openArena } from './support/editor-arena';

/* Issue 4450: the keyboard moves, copies and deletes what is selected, in a running SDK game. */

// It loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

test('the keyboard moves, copies and deletes what was clicked, and takes it back', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'a phone has no keyboard');
  await openArena(page, { dimension: '3d' });
  const spots = async () => (await arenaGame(page)).arena.map(({ position: [x, , z] }) => [x, z]);
  const hand = await creator(page, false);
  await hand.down(await middle(card(page, 'Goblin Brute')));
  await hand.move(await cell(page, 1, 4));
  await hand.up();
  await expect.poll(spots).toEqual([[1, 4]]);
  await page.keyboard.press('Escape');
  const at = await cell(page, 1, 4);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);

  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(key);
  await expect.poll(spots).toEqual([[3, 5]]);
  /* It is saved once the arrows stop. */
  await expect(page.getByLabel('Position X')).toHaveValue('3');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(spots).toEqual([[1, 4]]);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(spots).toEqual([[3, 5]]);

  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(async () => (await spots()).length).toBe(2);
  await page.keyboard.press('Delete');
  await expect.poll(spots).toEqual([[3, 5]]);

  const message = page.getByRole('textbox', { name: /change/i }).first();
  await page.mouse.click((await cell(page, 3, 5)).x, (await cell(page, 3, 5)).y);
  await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);
  await message.click();
  await page.keyboard.type('ab');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  expect(await spots()).toEqual([[3, 5]]);
});
