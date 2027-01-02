import { expect, test, type Page } from '@playwright/test';

import {
  buildSdkGame,
  inGame,
  joinByCode,
  openPlayer,
  playsOn,
  roomPages,
  startMatch,
  withRoom,
} from './support/room-players';

/*
 * A match runs a tick only once every player's input for it is here, so a late line made it stand still with nothing
 * said (#3881). Now the app says whom it waits for: nothing for a short wait, a ring, then the name. It never takes a
 * touch, and the room's own pause replaces it when the line is gone.
 */
test.use(roomPages);
test.describe.configure({ timeout: 180_000 });

type Seen = Window & { waitShown?: number };

/** Counts every time the wait comes up on this page, also between two looks of the test. */
async function countWaits(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = window as Seen;
    seen.waitShown = 0;
    let shown = false;
    new MutationObserver(() => {
      const now = document.querySelector('.match-waiting') !== null;
      if (now && !shown) seen.waitShown! += 1;
      shown = now;
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const waitsShown = (page: Page) => page.evaluate(() => (window as Seen).waitShown ?? 0);

test('the host sees whom the match waits for while the guest’s line stands still, and can still touch the game', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const [host, guest] = await Promise.all([
        openPlayer(browser, baseURL, harness, room, 'owner', game),
        openPlayer(browser, baseURL, harness, room, 'guest', game),
      ]);
      for (const { page } of [host, guest]) await joinByCode(page);
      await startMatch(room, [host.page, guest.page]);
      for (const { page } of [host, guest]) await playsOn(page);
      await countWaits(host.page);
      const waiting = host.page.locator('.match-waiting');

      // A slow but steady line: the match keeps its pace, and nothing comes up.
      guest.line.slow(80);
      await playsOn(host.page, 120);
      expect(await waitsShown(host.page)).toBe(0);
      guest.line.slow(0);

      // The line stands still: a ring, then the guest's name.
      guest.line.stall();
      await expect(waiting).toBeVisible();
      const guestName = await inGame(host.page, ({ net }) => net.seats.find(({ seat }) => seat === 1)?.name);
      await expect(waiting).toHaveText(`Waiting for ${guestName || 'Player 2'}`);
      const passesTouches = await waiting.evaluate((pill) => {
        const box = pill.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return getComputedStyle(pill).pointerEvents === 'none' && !pill.contains(hit);
      });
      expect(passesTouches).toBe(true);

      guest.line.flow();
      await expect(waiting).toBeHidden();
      await playsOn(host.page);
      expect(await waitsShown(host.page)).toBe(1);

      // The line is gone: the room pauses the match and says so itself.
      guest.line.cut();
      await expect.poll(() => room.state.pausedAt, { timeout: 30_000 }).not.toBe(0);
      await expect(waiting).toBeHidden();
    },
    { seatReconnectSec: 30 },
  );
});

test('a line that stands still stops the match in a clear pause on both pages, and it counts down once the line flows', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const [host, guest] = await Promise.all([
        openPlayer(browser, baseURL, harness, room, 'owner', game),
        openPlayer(browser, baseURL, harness, room, 'guest', game),
      ]);
      for (const { page } of [host, guest]) await joinByCode(page);
      await startMatch(room, [host.page, guest.page]);
      for (const { page } of [host, guest]) await playsOn(page);

      guest.line.stall();
      await expect(host.page.getByRole('group', { name: 'Go on without guest?' })).toBeVisible();
      await expect(host.page.locator('.match-waiting')).toBeHidden();
      // His own line is the lost one: his page blames nobody else.
      await expect(guest.page.getByRole('status').filter({ hasText: 'Reconnecting…' })).toBeVisible();
      await expect(guest.page.locator('.match-waiting')).toBeHidden();
      expect([...room.state.seats].every(({ connected }) => connected)).toBe(true);

      guest.line.flow();
      await expect.poll(() => room.state.matchResumeAt).not.toBe(0);
      await expect.poll(() => room.state.matchPausedBy).toBe('');
      for (const { page } of [host, guest]) {
        await expect(page.locator('.platform-pause-dialog')).toBeHidden();
        await expect(page.getByText('Reconnecting…')).toBeHidden();
        await playsOn(page);
      }
    },
    { seatReconnectSec: 30, seatLateSec: 2 },
  );
});
