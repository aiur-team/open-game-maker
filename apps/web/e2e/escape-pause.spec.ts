import { expect, test, type Page } from '@playwright/test';

import { gameState, openInGame, openKeyboardGame } from './support/keyboard-game';

/* Escape on a computer (#3774). The app never sees a key pressed inside a game, so the game and its frame report it. */
test.use({ serviceWorkers: 'block' });

const paused = (page: Page) => page.getByRole('dialog', { name: 'Paused' });

/** A press that is long enough to repeat. */
async function holdEscape(page: Page) {
  await page.keyboard.down('Escape');
  await page.waitForTimeout(300);
  for (let repeat = 0; repeat < 5; repeat++) {
    await page.keyboard.down('Escape');
    await page.waitForTimeout(40);
  }
  await page.keyboard.up('Escape');
}

for (const capability of ['creator', 'player'] as const)
  test(`Escape pauses and resumes a game for a ${capability}, who goes on with the keys`, async ({ page }) => {
    const frame = await openKeyboardGame(page, { capability });
    await frame.getByRole('button', { name: 'Play' }).click();
    await frame.locator('canvas').click();
    for (let round = 0; round < 2; round++) {
      await page.keyboard.press('Escape');
      await expect(paused(page)).toBeVisible();
      await expect.poll(() => gameState(frame)).toMatchObject({ paused: true });
      await page.keyboard.press('Escape');
      await expect(paused(page)).toBeHidden();
      await expect.poll(() => gameState(frame)).toMatchObject({ paused: false });
      /* The game counts on every step while Enter is down, so one press on a slow machine counts more than once. */
      const before = (await gameState(frame))!.count;
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await gameState(frame))!.count).toBeGreaterThan(before);
    }
  });

test('Escape pauses before the first click, and from the game’s own title', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a keyboard works the same at every size');
  const frame = await openKeyboardGame(page);
  for (const opens of [true, false, true, false]) {
    await page.keyboard.press('Escape');
    await expect(paused(page)).toBeVisible({ visible: opens });
  }
  const play = frame.getByRole('button', { name: 'Play' });
  await play.focus();
  await page.keyboard.press('Escape');
  await expect(paused(page)).toBeVisible();
  await paused(page).getByRole('button', { name: 'Resume' }).click();
  await expect(play).toBeFocused();
});

test('a game keeps the Escape that it uses itself', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a keyboard works the same at every size');
  const frame = await openKeyboardGame(page);
  const canvas = frame.locator('canvas');
  const stillPlays = async () => {
    // Long enough for a report of this Escape to arrive.
    await page.waitForTimeout(500);
    await expect(paused(page)).toBeHidden();
    expect(await gameState(frame)).toMatchObject({ paused: false });
  };
  await frame.getByRole('button', { name: 'Play' }).click();
  // The way out of its shop, also while the canvas has the keyboard.
  for (const focused of [frame.getByRole('button', { name: 'Buy' }), canvas]) {
    await openInGame(frame, 'openShop');
    await focused.focus();
    await holdEscape(page);
    await expect.poll(async () => (await gameState(frame))?.open).toBeUndefined();
    await stillPlays();
  }
  // The end of a name.
  await openInGame(frame, 'askName');
  const name = page.getByRole('dialog', { name: 'Your name' });
  await expect(name).toBeVisible();
  await holdEscape(page);
  await expect(name).toBeHidden();
  await stillPlays();
  // A text field of its own.
  await frame.evaluate(() => document.body.appendChild(document.createElement('input')).focus());
  await holdEscape(page);
  await stillPlays();
  await canvas.focus();
  await page.keyboard.press('Escape');
  await expect(paused(page)).toBeVisible();
});

test('a held Escape opens or closes the menu once', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a keyboard works the same at every size');
  const frame = await openKeyboardGame(page);
  await frame.getByRole('button', { name: 'Play' }).click();
  await frame.locator('canvas').click();
  for (const opens of [true, false, true]) {
    await holdEscape(page);
    await expect(paused(page)).toBeVisible({ visible: opens });
    await expect.poll(() => gameState(frame)).toMatchObject({ paused: opens });
  }
});
