import { expect, test, type Page } from '@playwright/test';

import {
  buildSdkGame,
  inGame,
  joinByCode,
  openPlayer,
  playsOn,
  roomPages,
  seated,
  startMatch,
  withRoom,
  type Room,
} from './support/room-players';
import { gameFrame, setHidden } from './support/visibility';

/*
 * Two windows side by side on one computer, in one online match (#3929). Each player has a browser of their own, and both
 * pages draw and stay connected all the time. Headless pages cannot take the focus from each other, so the window that is
 * clicked away from gets the events a browser sends then.
 */
test.use(roomPages);
test.describe.configure({ timeout: 300_000 });

/** The others' tick box to go on without a player whose page is hidden. It opens ten seconds after they left. */
const goOnWithout = (page: Page) => page.locator('.away-vote input');

const resume = (page: Page) => page.getByRole('button', { name: 'Resume', exact: true });
const tick = (page: Page) => inGame(page, ({ clock }) => clock.tick);

async function clickIntoAnotherWindow(page: Page): Promise<void> {
  for (const target of [page.mainFrame(), gameFrame(page)!]) {
    await target.evaluate(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event('blur'));
    });
  }
}

/** A pause from the menu stops every page on the same tick: neither board ran past the other. */
async function sameBoards(pages: readonly Page[]): Promise<void> {
  await pages[0]!.getByRole('button', { name: 'Menu' }).click({ force: true });
  await expect
    .poll(async () => {
      const ticks = await Promise.all(pages.map(tick));
      await pages[0]!.waitForTimeout(300);
      const later = await Promise.all(pages.map(tick));
      return new Set([...ticks, ...later]).size;
    })
    .toBe(1);
  await resume(pages.at(-1)!).click();
  for (const page of pages) await playsOn(page);
}

async function match(
  browser: Parameters<typeof openPlayer>[0],
  baseURL: string | undefined,
  run: (room: Room, pages: Page[]) => Promise<void>,
): Promise<void> {
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const players = await Promise.all(
        ['owner', 'guest'].map((userId) => openPlayer(browser, baseURL, harness, room, userId, game)),
      );
      const pages = players.map(({ page }) => page);
      for (const page of pages) await joinByCode(page);
      await startMatch(room, pages);
      for (const page of pages) await playsOn(page);
      await run(room, pages);
    },
    /* One second stands for the minute after which a lost connection would be given up. */
    { seatReconnectSec: 1 },
  );
}

test('clicking into the other window leaves the match running, and both boards stay equal', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'windows side by side are a computer thing');
  await match(browser, baseURL, async (room, pages) => {
    await clickIntoAnotherWindow(pages[1]!);
    for (const page of pages) await playsOn(page, 120);
    expect(room.state).toMatchObject({ pausedAt: 0, matchPausedBy: '' });
    await sameBoards(pages);
  });
});

test('a player whose page stays hidden is waited for, and comes back into their own seat', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'windows side by side are a computer thing');
  await match(browser, baseURL, async (room, pages) => {
    const [host, guest] = pages as [Page, Page];
    await setHidden(guest, true);
    await expect.poll(() => room.state.pausedAt).not.toBe(0);
    /* The box opens, long past the time a lost connection gets, and nobody ticks it. */
    await expect(goOnWithout(host)).toBeEnabled({ timeout: 60_000 });
    expect(room.state.pausedAt).not.toBe(0);
    expect(seated(room)).toEqual(['owner', 'guest']);
    await setHidden(guest, false);
    /* Coming back counts the match down by itself. */
    await expect.poll(() => room.state.matchPausedBy, { timeout: 30_000 }).toBe('');
    for (const page of [host, guest]) await playsOn(page);
    expect(seated(room)).toEqual(['owner', 'guest']);
    await sameBoards(pages);
  });
});

test('the other player goes on without one whose page stays hidden', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'windows side by side are a computer thing');
  await match(browser, baseURL, async (room, pages) => {
    const [host, guest] = pages as [Page, Page];
    await setHidden(guest, true);
    await expect.poll(() => room.state.pausedAt).not.toBe(0);
    /* Off until it can be used, instead of doing nothing when pressed. */
    await expect(goOnWithout(host)).toBeDisabled();
    await goOnWithout(host).click({ timeout: 60_000 });
    await expect.poll(() => seated(room).filter(Boolean)).toEqual(['owner']);
    await expect.poll(() => room.state.matchPausedBy, { timeout: 30_000 }).toBe('');
    await playsOn(host);
    /* Too late: what somebody reads whose lost connection took too long. */
    await setHidden(guest, false);
    await expect(
      guest.getByRole('status').filter({ hasText: 'A match is running. You join when it ends.' }),
    ).toBeVisible({ timeout: 60_000 });
    await playsOn(host);
  });
});
