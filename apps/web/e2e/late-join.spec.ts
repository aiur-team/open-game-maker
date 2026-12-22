import { expect, test, type Page } from '@playwright/test';

import {
  buildSdkGame,
  inGame,
  joinByCode,
  lookAway,
  openPlayer,
  playersIn,
  roomPages,
  seated,
  startMatch,
  withRoom,
  type Room,
} from './support/room-players';
import { setHidden } from './support/visibility';

/*
 * Two play, and a friend opens their invitation. Every page of a match waits for every player's input, so a seat for him
 * stopped the match until his page had loaded, and ended it when he closed that page (#3875).
 */
test.use(roomPages);
test.describe.configure({ timeout: 240_000 });

const waiting = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'A match is running. You join when it ends.' });

test('a late friend waits for the end of the match, which goes on without a stop', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(async (room, harness) => {
    const [host, guest, friend] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner', game),
      openPlayer(browser, baseURL, harness, room, 'guest', game),
      openPlayer(browser, baseURL, harness, room, 'friend', game),
    ]);
    const players = [host.page, guest.page];
    for (const page of players) await joinByCode(page);
    await startMatch(room, players);
    const { epoch } = room.state;

    // In the game, by the room's code. The game's request is answered at once, or it would give up.
    await joinByCode(friend.page);
    await expect(waiting(friend.page)).toBeVisible();
    await goesOn(room, players, epoch);
    await friend.page.close();
    await goesOn(room, players, epoch);

    // By the link. While the game loads he looks at the chat again, which would open the pause menu over everything.
    const link = await friend.newPage();
    await link.goto('/join/invite-1?test', { waitUntil: 'commit' });
    await setHidden(link, true);
    await expect(waiting(link)).toBeVisible({ timeout: 60_000 });
    await setHidden(link, false);
    await link.getByRole('button', { name: 'Back to games' }).click({ trial: true });
    await standsStill(link, () => goesOn(room, players, epoch));

    await inGame(host.page, ({ net }) => net.requestEnd());
    await expect(playersIn(link)).toHaveText([/^owner/, /^guest/, /^friend/]);
    await expect(waiting(link)).toBeHidden();
    await startMatch(room, [...players, link]);
    for (const page of [...players, link]) await stepsOn(page);
  }, 3);
});

test('a player who was away for too long waits for the next match, too', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(async (room, harness) => {
    const [host, guest, away] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner', game),
      openPlayer(browser, baseURL, harness, room, 'guest', game),
      openPlayer(browser, baseURL, harness, room, 'away', game),
    ]);
    const players = [host.page, guest.page];
    for (const page of [...players, away.page]) await joinByCode(page);
    await startMatch(room, [...players, away.page]);
    const { epoch } = room.state;

    await lookAway(away, room);
    away.line.restore();
    await setHidden(away.page, false);
    // Not the pause menu, in which he left his game: there is no match that he could resume.
    await expect(waiting(away.page)).toBeVisible();
    await expect(away.page.getByRole('button', { name: 'Resume' })).toBeHidden();
    await standsStill(away.page, () => goesOn(room, players, epoch));

    await inGame(host.page, ({ net }) => net.requestEnd());
    await expect(waiting(away.page)).toBeHidden();
    await startMatch(room, [...players, away.page]);
    for (const page of [...players, away.page]) await stepsOn(page);
  }, 3);
});

/** The room waits one second for a player who is gone, and each page plays for at least a second here. */
async function goesOn(room: Room, players: readonly Page[], epoch: string): Promise<void> {
  for (const page of players) await stepsOn(page);
  expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
  expect(seated(room)).toEqual(['owner', 'guest', '']);
}

const ticks = (page: Page) => inGame(page, ({ clock }) => clock.tick);

async function stepsOn(page: Page): Promise<void> {
  const before = (await ticks(page))!;
  await expect.poll(() => ticks(page)).toBeGreaterThan(before + 60);
}

/** The game behind the card makes no move and no sound of its own. */
async function standsStill(page: Page, meanwhile: () => Promise<void>): Promise<void> {
  const before = await ticks(page);
  await meanwhile();
  expect(await ticks(page)).toBe(before);
}
