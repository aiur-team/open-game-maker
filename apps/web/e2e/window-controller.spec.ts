import { expect, test, type Page } from '@playwright/test';

import { lobbyRoom } from './support/lobby-room';
import { gameFrame } from './support/visibility';

/*
 * A game in a room keeps running under the app's windows (#4643). Only the app's page sees the controller here, so a
 * press gets into the game through the host alone.
 */
test.use({ serviceWorkers: 'block' });
test.skip(({ isMobile }) => isMobile, 'the controller is read the same way at every size');

const [A, B, DOWN, START] = [0, 1, 13, 9];
type PadWindow = Window & { holdPad(button?: number): void };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    let held: number | undefined;
    const pad = { id: 'test', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], timestamp: 1 };
    const button = (pressed: boolean) => ({ pressed, touched: pressed, value: Number(pressed) });
    const buttons = () => Array.from({ length: 17 }, (_, index) => button(index === held));
    Object.assign(window, { holdPad: (index?: number) => (held = index) });
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => (window === window.top ? [{ ...pad, buttons: buttons() }] : []),
    });
  });
});

/** Long enough for both pollers to read the controller, and for the game to get what they send. */
const settle = (page: Page) => page.waitForTimeout(300);
async function hold(page: Page, button?: number) {
  await page.evaluate((index) => (window as unknown as PadWindow).holdPad(index), button);
  await settle(page);
}
async function press(page: Page, button: number) {
  await hold(page, button);
  await hold(page);
}
const presses = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __presses: string[] }).__presses);

/** The Invite window over the game's own lobby, which goes on behind it. */
async function openInvite(page: Page) {
  const room = await lobbyRoom(page, { user: 'host', game: true, countsPresses: true });
  await page.route('**/api/v1/games/game/rooms', (route) => route.fulfill({ json: room.joined }));
  await page.route(/\/api\/v1\/rooms\/[^/]+\/invites\?link=short$/u, (route) =>
    route.fulfill({ json: { url: 'https://maker.test/join/invite-1', code: 'ABCD' } }),
  );
  room.load();
  await page.goto('/g/game?test');
  await expect(page.frameLocator('.game-frame iframe').getByRole('button', { name: 'Ready' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('progressbar', { name: 'Loading' })).toBeHidden();
  // Start opens the menu and closes it, and none of it is the game's.
  await press(page, START);
  await expect(page.getByRole('dialog')).toBeVisible();
  await press(page, START);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await press(page, START);
  for (const name of ['More', 'Invite']) {
    await page.getByRole('button', { name, exact: true }).focus();
    await press(page, A);
  }
  const invite = page.getByRole('dialog', { name: 'Invite' });
  await expect(invite).toContainText('ABCD');
  await expect.poll(() => room.seat()?.connected).toBe(true);
  const before = [...(await presses(page))];
  return { invite, before, close: room.close };
}

for (const [name, button, action] of [
  ['A on Close', A, 'confirm'],
  ['B', B, 'back'],
] as const) {
  test(`${name} closes a window and does not press the game under it`, async ({ page }) => {
    const { invite, before, close } = await openInvite(page);
    try {
      // Nor did the presses that opened the menu and the window.
      expect.soft(before).toEqual([]);
      const closes = invite.getByRole('button', { name: 'Close' });
      if (button === A) {
        for (let step = 0; step < 4 && !(await closes.evaluate((it) => it === document.activeElement)); step += 1)
          await press(page, DOWN);
        await expect(closes).toBeFocused();
      }
      await hold(page, button);
      await expect(invite).toHaveCount(0);
      await settle(page);
      expect(await presses(page)).toEqual(before);
      // Let go and pressed again, it is the game's.
      await hold(page);
      await press(page, button);
      expect(await presses(page)).toEqual([...before, action]);
    } finally {
      await close();
    }
  });
}

for (const key of ['Enter', 'Escape']) {
  test(`${key} closes a window and does not press the game under it`, async ({ page }) => {
    const { invite, before, close } = await openInvite(page);
    try {
      if (key === 'Enter') await invite.getByRole('button', { name: 'Close' }).focus();
      await page.keyboard.down(key);
      await expect(invite).toHaveCount(0);
      await settle(page);
      // The browser repeats a key that stays down.
      await page.keyboard.down(key);
      await settle(page);
      await page.keyboard.up(key);
      expect(await presses(page)).toEqual(before);
      await page.keyboard.press('KeyW');
      expect(await presses(page)).toEqual([...before, 'KeyW']);
    } finally {
      await close();
    }
  });
}
