import { expect, test, type Page } from '@playwright/test';

import {
  buildSdkGame,
  inGame,
  joinByCode,
  lookAway,
  openPlayer,
  playersIn,
  playsOn,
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

test('late friends wait for the end of the match, which goes on without a stop', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const [host, guest, friend, other] = await Promise.all([
        openPlayer(browser, baseURL, harness, room, 'owner', game),
        openPlayer(browser, baseURL, harness, room, 'guest', game),
        openPlayer(browser, baseURL, harness, room, 'friend', game),
        openPlayer(browser, baseURL, harness, room, 'other', game),
      ]);
      const players = [host.page, guest.page];
      for (const page of players) await joinByCode(page);
      await startMatch(room, players);
      const { epoch } = room.state;

      await friend.page.goto('/join/invite-1?test');
      await expect(waiting(friend.page)).toBeVisible({ timeout: 60_000 });
      await goesOn(room, players, epoch);
      await friend.page.close();
      await goesOn(room, players, epoch);

      // Once more. While the game loads he looks at the chat, which would open the pause menu over everything.
      const link = await friend.newPage();
      await link.goto('/join/invite-1?test', { waitUntil: 'commit' });
      await setHidden(link, true);
      await expect(waiting(link)).toBeVisible({ timeout: 60_000 });
      await setHidden(link, false);
      await link.getByRole('button', { name: 'Back to games' }).click({ trial: true });

      // Another one enters the code in the game. Its request is answered at once, or the game would give up.
      await joinByCode(other.page);
      await expect(waiting(other.page)).toBeVisible();
      const late = [link, other.page];
      await standStill(late, () => goesOn(room, players, epoch));

      await inGame(host.page, ({ net }) => net.requestEnd());
      await expect.poll(() => seated(room).sort()).toEqual(['friend', 'guest', 'other', 'owner']);
      await expect(playersIn(link)).toHaveCount(4);
      for (const page of late) await expect(waiting(page)).toBeHidden();
      await startMatch(room, [...players, ...late]);
      for (const page of [...players, ...late]) await playsOn(page);
    },
    { maxPlayers: 4 },
  );
});

test('a player who was away for too long waits for the next match, too', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const [host, guest, away] = await Promise.all([
        openPlayer(browser, baseURL, harness, room, 'owner', game),
        openPlayer(browser, baseURL, harness, room, 'guest', game),
        openPlayer(browser, baseURL, harness, room, 'away', game),
      ]);
      const players = [host.page, guest.page];
      for (const page of [...players, away.page]) await joinByCode(page);
      await startMatch(room, [...players, away.page]);
      const { epoch } = room.state;

      await lookAway(away, room, players);
      away.line.restore();
      await setHidden(away.page, false);
      // Not the pause menu, in which he left his game: there is no match that he could resume.
      await expect(waiting(away.page)).toBeVisible({ timeout: 60_000 });
      await expect(away.page.getByRole('button', { name: 'Resume' })).toBeHidden();
      await standStill([away.page], () => goesOn(room, players, epoch));

      await inGame(host.page, ({ net }) => net.requestEnd());
      await expect(waiting(away.page)).toBeHidden();
      await startMatch(room, [...players, away.page]);
      for (const page of [...players, away.page]) await playsOn(page);
    },
    { maxPlayers: 3 },
  );
});

/** The room waits one second for a player who is gone, and each page plays for at least a second here. */
async function goesOn(room: Room, players: readonly Page[], epoch: string): Promise<void> {
  for (const page of players) await playsOn(page, 60);
  expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
  expect(seated(room).filter(Boolean)).toEqual(['owner', 'guest']);
}

/** The games behind the card make no move and no sound of their own. */
async function standStill(pages: readonly Page[], meanwhile: () => Promise<void>): Promise<void> {
  const ticks = () => Promise.all(pages.map((page) => inGame(page, ({ clock }) => clock.tick)));
  const before = await ticks();
  await meanwhile();
  expect(await ticks()).toEqual(before);
}
