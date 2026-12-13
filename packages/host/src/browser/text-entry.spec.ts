import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 640, height: 480 }, hasTouch: true });

const PAD = { east: 1, south: 0, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;

async function injectPad(page: Page) {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.__pad = { buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    const pad = { id: 'simulated', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0] };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ ...pad, buttons: window.__pad.buttons }] });
  });
}

async function setPadButton(page: Page, button: keyof typeof PAD, pressed: boolean) {
  await page.evaluate(
    async ({ index, pressed }) => {
      const key = window.__pad.buttons[index]!;
      Object.assign(key, { pressed, value: Number(pressed) });
      // Let the host see the edge before changing the sampled state again.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    },
    { index: PAD[button], pressed },
  );
}

async function pressPad(page: Page, button: keyof typeof PAD) {
  await setPadButton(page, button, true);
  await setPadButton(page, button, false);
}

async function openFixture(page: Page) {
  await page.goto('/?template=menu&textEntry=1');
  await expect.poll(() => page.evaluate(() => window.__host.ready[0]?.id)).toBe('menu-fixture');
  const game = page.frameLocator('iframe[title="Game"]');
  const play = game.locator('#play[data-gm-focus]');
  const entry = game.getByRole('button', { name: 'Enter initials' });
  const result = game.locator('#initials-result');
  const dialog = page.getByRole('dialog', { name: 'Your initials' });
  await expect(play).toBeVisible();
  await entry.click();
  await expect(dialog).toBeVisible();
  return { dialog, entry, play, result };
}

test('enters initials on the 640×480 Mini layout while the game menu is suspended', async ({ page }, testInfo) => {
  await injectPad(page);
  const { dialog, entry, play, result } = await openFixture(page);
  const key = (name: string) => dialog.getByRole('button', { name, exact: true });

  // PlayerName640 centers the grid and slots between the title and controller hints.
  expect((await dialog.locator('.ogm-text-entry-slots').boundingBox())?.y).toBe(107);
  await expect(key('Q')).toBeFocused();
  await pressPad(page, 'down');
  for (let steps = 0; steps < 7; steps += 1) await pressPad(page, 'right');
  await expect(key('K')).toBeFocused();
  await pressPad(page, 'east');
  await pressPad(page, 'up');
  for (let steps = 0; steps < 5; steps += 1) await pressPad(page, 'left');
  await expect(key('E')).toBeFocused();
  await pressPad(page, 'east');
  await pressPad(page, 'down');
  await pressPad(page, 'down');
  for (let steps = 0; steps < 3; steps += 1) await pressPad(page, 'right');
  await expect(key('V')).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveText('Entered text: KE');
  const screenshot = testInfo.outputPath('player-name-640x480.png');
  await page.screenshot({ path: screenshot });
  await testInfo.attach('PlayerName640', { path: screenshot, contentType: 'image/png' });

  // Keep confirm held through dismissal. Play must stay unactivated until a fresh press.
  await setPadButton(page, 'east', true);
  await pressPad(page, 'start');
  await expect(dialog).toBeHidden();
  await expect(result).toHaveText('KEV');
  await expect(play).toBeVisible();
  await expect(result).not.toHaveAttribute('data-attacked');
  await setPadButton(page, 'east', false);

  await entry.click();
  await expect(dialog).toBeVisible();
  await pressPad(page, 'south');
  await expect(dialog).toBeHidden();
  await expect(result).toHaveText('Cancelled');
  await expect(play).toBeVisible();
  await expect(result).not.toHaveAttribute('data-attacked');
  await pressPad(page, 'east');
  await expect(result).toHaveAttribute('data-attacked', 'true');
});

test('accepts keyboard input and touch on the same grid', async ({ page }) => {
  const { dialog, result } = await openFixture(page);
  await page.keyboard.press('ArrowDown');
  for (let steps = 0; steps < 7; steps += 1) await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: 'K', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'E', exact: true }).tap();
  await page.keyboard.press('Backspace');
  await dialog.getByRole('button', { name: 'V', exact: true }).tap();
  await dialog.getByRole('button', { name: 'Done' }).tap();
  await expect(result).toHaveText('KV');
});

test('returns the result to SDK mount before the game signals Ready', async ({ page }) => {
  await page.goto('/?template=menu&textEntry=mount');
  const dialog = page.getByRole('dialog', { name: 'Your initials' });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.__host.ready)).toHaveLength(0);
  await page.keyboard.press('KeyQ');
  await dialog.getByRole('button', { name: 'Done' }).tap();
  await expect.poll(() => page.evaluate(() => window.__host.ready[0]?.id)).toBe('menu-fixture');
  const game = page.frameLocator('iframe[title="Game"]');
  await expect(game.locator('#initials-result')).toHaveText('Q');
});
