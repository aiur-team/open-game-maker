import { existsSync } from 'node:fs';
import { chromium, expect, test, webkit, type Locator, type Page } from '@playwright/test';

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

async function openFixture(page: Page, text: 'initials' | 'name' = 'initials') {
  await page.goto(`/?template=menu&textEntry=${text === 'name' ? 'name' : '1'}`);
  await expect.poll(() => page.evaluate(() => window.__host.ready[0]?.id)).toBe('menu-fixture');
  const game = page.frameLocator('iframe[title="Game"]');
  const play = game.locator('#play[data-gm-focus]');
  const entry = game.getByRole('button', { name: `Enter ${text}` });
  const result = game.locator('#initials-result');
  const dialog = page.getByRole('dialog', { name: text === 'name' ? "Your ship's name" : 'Your initials' });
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

/** The letters a player can read: the whole slot is inside the row, and the letter is no wider than its slot. */
function visibleLetters(dialog: Locator) {
  return dialog.locator('.ogm-text-entry-slots').evaluate((row) => {
    const { left, right } = row.getBoundingClientRect();
    const readable = [...row.children].filter((slot) => {
      const box = slot.getBoundingClientRect();
      return box.left >= left - 0.5 && box.right <= right + 0.5 && slot.scrollWidth <= slot.clientWidth;
    });
    return readable.map((slot) => slot.textContent).join('');
  });
}

// #3650: WebKit gave the row the width of its letters, so a phone showed only the last three of a name.
for (const engine of [chromium, webkit]) {
  test(`${engine.name()} shows a ten-letter name in full on a phone`, async ({ baseURL }, testInfo) => {
    // CI installs WebKit for this suite, so a missing browser there is a failure, not a skip.
    const ci = Boolean(
      // eslint-disable-next-line no-restricted-properties
      process.env.CI,
    );
    test.skip(engine === webkit && !ci && !existsSync(webkit.executablePath()), 'WebKit is not installed');
    // The config's launch arguments are Chromium's, and WebKit does not start with them.
    const browser = await engine.launch(engine === webkit ? { args: [] } : {});
    try {
      const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
      await injectPad(page);
      const { dialog, result } = await openFixture(page, 'name');
      const letters = () => visibleLetters(dialog);
      await expect(dialog.getByRole('heading')).toHaveText("Your ship's name");

      // The name comes back in full from a save, while typing the widest letters, and after each way to delete one.
      expect(await letters()).toBe('Marigold');
      await page.keyboard.type('WM');
      expect(await letters()).toBe('MarigoldWM');
      const screenshot = testInfo.outputPath(`player-name-390x844-${engine.name()}.png`);
      await page.screenshot({ path: screenshot });
      await testInfo.attach('PlayerName', { path: screenshot, contentType: 'image/png' });
      await pressPad(page, 'south');
      expect(await letters()).toBe('MarigoldW');
      await dialog.getByRole('button', { name: 'Backspace' }).tap();
      expect(await letters()).toBe('Marigold');
      await page.keyboard.press('Backspace');
      expect(await letters()).toBe('Marigol');

      // Narrower than ten readable slots, the row follows the next letter in both directions.
      await page.setViewportSize({ width: 240, height: 844 });
      await page.keyboard.type('WMW');
      expect(await letters()).toMatch(/^.+WMW$/);
      for (let count = 0; count < 5; count += 1) await page.keyboard.press('Backspace');
      expect(await letters()).toBe('Marig');

      // The handheld keeps its 50px slots with 10px between them.
      await page.setViewportSize({ width: 640, height: 480 });
      const slots = await dialog.locator('.ogm-text-entry-slot').evaluateAll((all) =>
        all.map((slot) => {
          const { x, y, width, height } = slot.getBoundingClientRect();
          return [x, y, width, height].map(Math.round);
        }),
      );
      expect(slots).toEqual(Array.from({ length: 10 }, (_, index) => [25 + index * 60, 107, 50, 58]));

      await dialog.getByRole('button', { name: 'Done' }).tap();
      await expect(result).toHaveText('Marig');
    } finally {
      await browser.close();
    }
  });
}
