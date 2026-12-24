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

interface FixtureOptions {
  text?: 'initials' | 'name' | 'code';
  /** The Mini has nothing but its buttons. Everything else follows what the player used last. */
  tier?: 'mini' | 'web';
  /** `script` opens the entry without a press or a tap, as a game does that asks by itself. */
  by?: 'mouse' | 'touch' | 'script';
}

async function openFixture(page: Page, { text = 'initials', tier = 'mini', by = 'mouse' }: FixtureOptions = {}) {
  await page.goto(`/?template=menu&tier=${tier}&textEntry=${text === 'initials' ? '1' : text}`);
  await expect.poll(() => page.evaluate(() => window.__host.ready[0]?.id)).toBe('menu-fixture');
  const game = page.frameLocator('iframe[title="Game"]');
  const play = game.locator('#play[data-gm-focus]');
  const entry = game.getByRole('button', { name: `Enter ${text}` });
  const result = game.locator('#initials-result');
  const title = { name: "Your ship's name", initials: 'Your initials', code: 'Enter code' }[text];
  const dialog = page.getByRole('dialog', { name: title });
  const open = async (way: FixtureOptions['by']) => {
    if (way === 'mouse') await entry.click();
    else if (way === 'touch') await entry.tap();
    else await entry.evaluate((button: HTMLButtonElement) => button.click());
    await expect(dialog).toBeVisible();
  };
  await expect(play).toBeVisible();
  await open(by);
  return { dialog, entry, field: dialog.getByRole('textbox', { name: title }), open, play, result };
}

test('enters initials on the 640×480 Mini layout while the game menu is suspended', async ({ page }, testInfo) => {
  await injectPad(page);
  const { dialog, entry, play, result } = await openFixture(page);
  const key = (name: string) => dialog.getByRole('button', { name, exact: true });

  // PlayerName640, with one field for its slots and the keys at the bottom: 16px above the 44px of controller hints.
  const done = (await key('Done').boundingBox())!;
  expect(done.y + done.height).toBe(480 - 44 - 16);
  expect(await dialog.locator('.ogm-text-entry-field').boundingBox()).toEqual({
    x: 235,
    y: 104,
    width: 170,
    height: 58,
  });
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
  await expect(dialog.locator('.ogm-text-entry-field')).toHaveCSS('box-shadow', /0px -4px 0px 0px inset/);
  expect(await readable(dialog, 480)).toEqual({ apart: true, inside: true, whole: true });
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

test('follows what the player used last, in the middle of a name', async ({ page }) => {
  await injectPad(page);
  const { dialog, field, open, result } = await openFixture(page, { text: 'name', tier: 'web' });
  const q = dialog.getByRole('button', { name: 'Q', exact: true });
  await expect(q).toBeHidden();
  // The given name is selected on a computer, so the first letter replaces it.
  await expect(field).toBeFocused();
  await page.keyboard.type('Ke');
  await expect(field).toHaveValue('Ke');

  // Start would accept the name. The first press only brings the letters.
  await pressPad(page, 'start');
  await expect(q).toBeFocused();
  await pressPad(page, 'south');
  await expect(dialog.getByRole('status')).toHaveText('Entered text: KeQ');
  // The letter that brings the field lands in it, and so does a paste.
  await page.keyboard.press('x');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('KeQx');
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await expect(result).toHaveText('eQx');

  // The next entry that opens by itself still knows about the keyboard, and then about the controller.
  await open('script');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(result).toHaveText('Cancelled');
  await pressPad(page, 'up');
  await open('script');
  await expect(q).toBeFocused();
  await dialog.getByRole('button', { name: 'W', exact: true }).click();
  await expect(field).toHaveValue('MarigoldW');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(result).toHaveText('Cancelled');
});

// Kevin, 2026-12-23, on a room code in Blobs: "onscreen keyboard shown even though on desktop", "not even querty".
test('takes a room code from the keyboard in a narrow window, and gives a controller a real keyboard', async ({
  page,
}, testInfo) => {
  await injectPad(page);
  await page.setViewportSize({ width: 420, height: 800 });
  const { dialog, field, open, result } = await openFixture(page, { text: 'code', tier: 'web' });
  const key = (name: string) => dialog.getByRole('button', { name, exact: true });
  const shot = async (name: string) => {
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  await expect(field).toBeFocused();
  await expect(key('Q')).toBeHidden();
  await shot('code-computer-narrow');
  await page.keyboard.insertText('https://play.test/join/aB_9');
  await page.keyboard.press('Enter');
  await expect(result).toHaveText('https://play.test/join/aB_9');

  await pressPad(page, 'up');
  await open('script');
  await expect(key('Q')).toBeVisible();
  await expect(key('q')).toHaveCount(0);
  for (const [name, width, height] of [
    ['phone', 390, 844],
    ['sideways', 844, 390],
    ['handheld', 640, 480],
    ['computer', 1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The entry follows the browser's resize event, which can come after the size itself.
    await expect.poll(() => readable(dialog, height), name).toEqual({ apart: true, inside: true, whole: true });
    const grid = dialog.getByRole('group', { name: 'Keyboard' });
    const fits = () => grid.evaluate((keys) => keys.scrollHeight <= keys.clientHeight);
    await expect.poll(fits, `${name} without scrolling`).toBe(true);
    await shot(`code-${name}`);
  }
  const press = async (...buttons: (keyof typeof PAD)[]) => {
    for (const button of buttons) await pressPad(page, button);
  };
  // From 1 past Q, A and Shift to the key that brings the symbols, then up to them.
  const place = await dialog.locator('.ogm-text-entry-field').boundingBox();
  await press('down', 'down', 'down', 'down', 'south');
  await expect(key('Q')).toBeHidden();
  expect(await dialog.locator('.ogm-text-entry-field').boundingBox()).toEqual(place);
  await expect(key('Letters')).toBeFocused();
  await shot('code-computer-symbols');
  await press('up', 'south', 'down', 'south');
  await expect(key('Symbols')).toBeFocused();
  await press('up', 'south', 'up', 'up', 'south', 'up', 'south');
  await pressPad(page, 'start');
  await expect(result).toHaveText('-q1');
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

// Most phone keyboards send every word in steps. A field that changes it in between gets the word again with each step.
test('takes a word that a phone keyboard composes once, and in plain letters', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog, field, result } = await openFixture(page, { text: 'name', tier: 'web', by: 'touch' });
  const phone = await page.context().newCDPSession(page);
  await field.tap();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  for (const text of ['Z', 'Zo', 'Zo\u00eb', 'Zo\u00ebbellas', 'Zo\u00ebbellastar']) {
    await phone.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  }
  await expect(field).toHaveValue('Zo\u00ebbellastar');
  await expect(dialog.locator('.ogm-text-entry-echo')).toBeVisible();
  await expect(dialog.locator('.ogm-text-entry-echo')).toHaveText('Zoebellastar');
  await expect(dialog.locator('.ogm-text-entry-echo s')).toHaveText('ar');
  await phone.send('Input.insertText', { text: 'Zo\u00ebbellastar' });
  // The keyboard still counts on its own letters, until the player taps the text or is done.
  await expect(field).toHaveValue('Zo\u00ebbellastar');
  await field.tap();
  await expect(field).toHaveValue('Zoebellast');
  await expect(dialog.locator('.ogm-text-entry-echo')).toBeHidden();
  // Android's Done is an Enter that can come before the word is ended.
  await page.keyboard.press('Control+A');
  await phone.send('Input.imeSetComposition', { text: 'Zo\u00eb', selectionStart: 3, selectionEnd: 3 });
  await page.keyboard.press('Enter');
  await expect(result).toHaveText('Zoe');
});

/** What a phone does when its keyboard opens: less of the page is left to see. */
async function openPhoneKeyboard(page: Page, height: number) {
  await page.evaluate((height) => {
    Object.defineProperty(visualViewport!, 'height', { configurable: true, get: () => height });
    visualViewport!.dispatchEvent(new Event('resize'));
  }, height);
}

/** Whether all of the text can be read where it stands, and all parts of the entry stand in the visible room. */
function readable(dialog: Locator, height: number) {
  return dialog.evaluate((root, height) => {
    const parts = [...root.querySelectorAll('h2, .ogm-text-entry-field, button')].filter((part) =>
      part.checkVisibility(),
    );
    const boxes = parts.map((part) => part.getBoundingClientRect());
    const inside = boxes.every(
      (box) => box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= height,
    );
    const apart = boxes.every((box, index) =>
      boxes
        .slice(index + 1)
        .every(
          (other) =>
            box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top,
        ),
    );
    const input = root.querySelector('input')!;
    const echo = root.querySelector('.ogm-text-entry-echo')!;
    const whole = [input, echo].every((line) => line.scrollWidth <= line.clientWidth);
    return { apart, inside, whole };
  }, height);
}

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
      const { dialog, field, result } = await openFixture(page, { text: 'name', tier: 'web', by: 'touch' });
      const shot = async (name: string) => {
        const path = testInfo.outputPath(`${name}-${engine.name()}.png`);
        await page.screenshot({ path });
        await testInfo.attach(name, { path, contentType: 'image/png' });
      };
      const good = { apart: true, inside: true, whole: true };
      await expect(dialog.getByRole('heading')).toHaveText("Your ship's name");

      // The field blinks until the phone's keyboard is there. A tap anywhere brings it.
      const waiting = dialog.locator('[data-waiting]');
      await expect(waiting).toBeVisible();
      expect(await readable(dialog, 844)).toEqual(good);
      // The app's own form (Kevin, 2026-12-23): a card, the flat field, and Done as wide as the field under it.
      const box = async (part: string) => (await dialog.locator(`.ogm-text-entry-${part}`).boundingBox())!;
      const [card, flat, done] = [await box('card'), await box('field'), await box('done')];
      expect(card.x).toBe(16);
      expect(flat.height).toBe(52);
      expect(done).toMatchObject({ x: flat.x, y: flat.y + flat.height + 12, width: flat.width });
      await expect(dialog.locator('.ogm-text-entry-word')).toBeVisible();
      await shot('phone-waiting');
      await page.touchscreen.tap(195, 600);
      await expect(waiting).toHaveCount(0);
      await expect(field).toBeFocused();
      await openPhoneKeyboard(page, 480);
      await page.keyboard.type('WM');
      await expect(field).toHaveValue('MarigoldWM');
      expect(await readable(dialog, 480)).toEqual(good);
      await shot('phone');

      // Sideways the keyboard leaves room for two rows, or only for one.
      await page.setViewportSize({ width: 844, height: 390 });
      for (const height of [136, 104]) {
        await openPhoneKeyboard(page, height);
        expect(await readable(dialog, height)).toEqual(good);
        await shot(`sideways-${height}`);
      }

      // A controller brings the letters, and the phone's keyboard goes.
      await page.setViewportSize({ width: 390, height: 844 });
      await pressPad(page, 'south');
      await openPhoneKeyboard(page, 844);
      expect(await readable(dialog, 844)).toEqual(good);
      await shot('phone-letters');
      await pressPad(page, 'east');
      await expect(dialog.getByRole('status')).toHaveText('Entered text: MarigoldW');
      await dialog.getByRole('button', { name: 'Backspace' }).tap();
      await expect(field).toHaveValue('Marigold');
      await dialog.getByRole('button', { name: 'Done' }).tap();
      await expect(result).toHaveText('Marigold');
    } finally {
      await browser.close();
    }
  });
}
