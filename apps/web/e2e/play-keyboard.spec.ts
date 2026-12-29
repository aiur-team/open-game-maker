import { expect, test, type Frame, type Page } from '@playwright/test';

import {
  gameState,
  installKeyboardGame,
  openInGame,
  openKeyboardGame,
  shownKeyboardGame,
} from './support/keyboard-game';
import { gameFrame, setHidden } from './support/visibility';

/*
 * A running game has the keyboard without a click into it first (#3978). W goes to the page here, as a player presses it:
 * the browser gives it to whatever has the focus.
 */
test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'nothing moves on a touchscreen: play-keyboard-phone.spec.ts');

const count = async (frame: Frame) => (await gameState(frame))!.count;
const paused = (page: Page) => page.getByRole('dialog', { name: 'Paused' });
const play = (frame: Frame) => frame.getByRole('button', { name: 'Play' });

/** Long enough for the focus to move, if anything still moves it. */
const settle = (page: Page) => page.waitForTimeout(500);

async function gameHears(page: Page, frame: Frame) {
  await settle(page);
  /* A menu of the game (its title) takes W itself; Enter on it is the game hearing the keyboard. */
  if ((await gameState(frame))!.open) {
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
    await settle(page);
  }
  const before = await count(frame);
  await page.keyboard.press('KeyW');
  await expect.poll(() => count(frame)).toBeGreaterThan(before);
}

async function gameDoesNotHear(page: Page, frame: Frame) {
  await settle(page);
  const before = await count(frame);
  await page.keyboard.press('KeyW');
  await settle(page);
  expect(await count(frame)).toBe(before);
}

const outline = (element: Element) => getComputedStyle(element).outlineStyle;
async function showsNoRing(page: Page, frame: Frame) {
  expect(await page.locator('.game-frame iframe').evaluate(outline)).toBe('none');
  expect(await frame.locator('canvas').evaluate(outline)).toBe('none');
}

test('a game has the keys right after Play in the list', async ({ page }) => {
  await installKeyboardGame(page);
  const listed = { id: 'game', title: 'Goblin Cellar', ownerId: 'u1', canEdit: true, repo: null, choices: {} };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: [{ ...listed, createdAt: '2026-10-20T00:00:00Z' }] } }),
  );
  await page.goto('/all?test&spotlight=game');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const frame = await shownKeyboardGame(page);
  await gameHears(page, frame);
});

/* Safari lets the script of a game from another origin move the focus only during a press, so its keys must work from there. */
test('a game hears the keys with no click at all', async ({ page }) => {
  await gameHears(page, await openKeyboardGame(page));
});

test('a game has the keys by its address, from its title on, and again after Restart', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  await expect(play(frame)).toBeFocused();
  // The title takes this Enter, and the game that starts does not count it as well.
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
  expect(await count(frame)).toBe(0);
  await showsNoRing(page, frame);
  await gameHears(page, frame);
  await showsNoRing(page, frame);

  await page.keyboard.press('Escape');
  await paused(page).getByRole('button', { name: 'Restart' }).click();
  await expect.poll(() => gameFrame(page) !== undefined && gameFrame(page) !== frame).toBe(true);
  const again = await shownKeyboardGame(page);
  await gameHears(page, again);
});

test('a game keeps the keys when a screen of its own goes away', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  const canvas = frame.locator('canvas');
  await play(frame).click();
  await gameHears(page, frame);
  // A name field of its own has the keys. While it is still there, only a click gives them to something else.
  await frame.evaluate(() => document.body.appendChild(document.createElement('input')).focus());
  const field = frame.locator('input');
  await gameDoesNotHear(page, frame);
  await expect(field).toHaveValue('w');
  await field.evaluate((element: HTMLInputElement) => element.blur());
  await gameDoesNotHear(page, frame);
  await field.focus();
  await field.evaluate((element) => element.remove());
  await gameHears(page, frame);
  // The browser takes them from the canvas for a click on a place that cannot have them.
  await frame.evaluate(() => {
    const start = Object.assign(document.createElement('div'), { textContent: 'Click to start' });
    Object.assign(start.style, { position: 'fixed', inset: 0 });
    start.onclick = () => start.remove();
    document.body.append(start);
  });
  await frame.getByText('Click to start').click();
  await expect(canvas).toBeFocused();
  await gameHears(page, frame);
});

test('a game that listens on its page has the keys too', async ({ page }) => {
  const frame = await openKeyboardGame(page, { keys: 'window' });
  await play(frame).click();
  await gameHears(page, frame);
});

test('a click into the game while it loads does not lose the keys', async ({ page }) => {
  await installKeyboardGame(page);
  const asked = Promise.withResolvers<void>();
  const loads = Promise.withResolvers<void>();
  await page.route('**/api/v1/artifacts/bytes/game/**/game.js', async (route) => {
    asked.resolve();
    await loads.promise;
    await route.fallback();
  });
  await page.goto('/g/game?test');
  await asked.promise;
  await page.mouse.click(400, 300);
  await expect(page.locator('.game-frame iframe')).toBeFocused();
  loads.resolve();
  await gameHears(page, await shownKeyboardGame(page));
});

test('a press on a controller counts once in a game that has the keys', async ({ page }) => {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 1 };
    Object.assign(window, {
      pressPad: (pressed: boolean) => (buttons[0] = { pressed, touched: pressed, value: +pressed }),
    });
    Object.defineProperty(navigator, 'getGamepads', { value: () => [{ ...pad, buttons: [...buttons] }] });
  });
  const frame = await openKeyboardGame(page);
  // The game and the page both read a controller, each through its own browser call.
  const press = async (pressed: boolean) => {
    for (const target of [page.mainFrame(), frame])
      await target.evaluate(
        (down) => (window as Window & { pressPad?(down: boolean): void }).pressPad?.(down),
        pressed,
      );
    await page.waitForTimeout(150);
  };
  await settle(page);
  await press(true);
  await press(false);
  await expect.poll(async () => (await gameState(frame))!.open).toBeUndefined();
  await openInGame(frame, 'openLevels');
  await press(true);
  await press(false);
  expect((await gameState(frame))!.open).toBe('level');
  await press(true);
  await press(false);
  expect((await gameState(frame))!.open).toBeUndefined();
  const before = await count(frame);
  await press(true);
  await press(false);
  expect(await count(frame)).toBeGreaterThan(before);
});

test('the game takes the keys from nothing else', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  await play(frame).click();
  await gameHears(page, frame);

  // The menu, and the game again once it is closed.
  await page.keyboard.press('Escape');
  await expect(paused(page).getByRole('button', { name: 'Resume' })).toBeFocused();
  await gameDoesNotHear(page, frame);
  await expect(paused(page).getByRole('button', { name: 'Resume' })).toBeFocused();
  await page.keyboard.press('Escape');
  await gameHears(page, frame);
  await showsNoRing(page, frame);

  // The options of a run.
  await openInGame(frame, 'askOptions');
  const options = page.getByRole('dialog', { name: 'New run' });
  await expect(options.getByRole('button', { name: 'Play' })).toBeFocused();
  await gameDoesNotHear(page, frame);
  await options.getByRole('button', { name: 'Play' }).click();
  await expect(options).toBeHidden();
  await gameHears(page, frame);

  // A name that the host asks for.
  await openInGame(frame, 'askName');
  const name = page.getByRole('dialog', { name: 'Your name' });
  await expect(name).toBeVisible();
  await page.keyboard.press('KeyW');
  await gameDoesNotHear(page, frame);
  await expect(name.getByRole('textbox')).toHaveValue(/^ww$/iu);
  await page.keyboard.press('Escape');
  await expect(name).toBeHidden();
  await gameHears(page, frame);

  // Whatever else on the page someone went to, such as the Menu button.
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.focus();
  await gameDoesNotHear(page, frame);
  await expect(menu).toBeFocused();
});

test('a sheet with nothing in focus, and a page in the background, keep the keys from the game', async ({ page }) => {
  const frame = await openKeyboardGame(page);
  await play(frame).click();
  await gameHears(page, frame);
  await page.evaluate(() => {
    const sheet = Object.assign(document.createElement('div'), { id: 'sheet', textContent: 'A sheet' });
    sheet.setAttribute('role', 'dialog');
    document.body.append(sheet);
    (document.activeElement as HTMLElement).blur();
  });
  await gameDoesNotHear(page, frame);
  await page.evaluate(() => document.getElementById('sheet')!.remove());
  await gameHears(page, frame);
  await setHidden(page, true);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await gameDoesNotHear(page, frame);
});

test('the editor keeps the keys', async ({ page }) => {
  await installKeyboardGame(page);
  await page.goto('/g/game?test&mode=edit');
  await shownKeyboardGame(page);
  await settle(page);
  await settle(page);
  await expect(page.locator('.game-frame iframe')).not.toBeFocused();
});
