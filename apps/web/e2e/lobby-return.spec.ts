import { expect, test } from '@playwright/test';

import {
  buildSdkGame,
  comeBack,
  inGame,
  joinByCode,
  lobbyOf,
  lookAway,
  menuOf,
  names,
  openPlayer,
  playersIn,
  playsOn,
  roomPages,
  seated,
  sleep,
  startMatch,
  tables,
  withRoom,
} from './support/room-players';
import { setHidden } from './support/visibility';
import { GAMES_PAGE } from './support/games-page';

/*
 * A host opens a room on his phone, sends the invitation from another app and comes back two minutes later. By then the
 * phone has put the page to sleep and its connection is gone, as is his seat's rejoin window (#3857).
 */
test.use(roomPages);
test.describe.configure({ timeout: 240_000 });

test('two players who were each away for two minutes start their match from the room panel', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  await withRoom(async (room, harness) => {
    const [host, friend] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner'),
      openPlayer(browser, baseURL, harness, room, 'friend'),
    ]);
    // The seats go in the order of arrival, whichever page loads faster.
    await host.page.goto('/join/invite-1?test');
    await expect.poll(() => seated(room)[0], { timeout: 60_000 }).toBe('owner');
    await friend.page.goto('/join/invite-1?test');
    for (const { page } of [host, friend]) await expect(playersIn(page)).toHaveCount(2, { timeout: 60_000 });

    await lookAway(host, room);
    await expect(playersIn(friend.page)).toHaveText([/^friend/]);
    await lobbyOf(friend.page).getByRole('button', { name: 'Ready' }).click();
    await expect(lobbyOf(friend.page).getByRole('button', { name: 'Start' })).toBeEnabled();
    await comeBack(host, room);
    for (const { page } of [host, friend]) await expect(playersIn(page)).toHaveText([/^owner/, /^friend/]);

    // The friend opens the invitation once more, and then finds his old page, too.
    await lookAway(friend, room);
    await expect(playersIn(host.page)).toHaveText([/^owner/]);
    friend.line.restore();
    const link = await friend.newPage();
    await link.goto('/join/invite-1?test');
    await expect(playersIn(link)).toHaveText([/^owner/, /^friend/], { timeout: 60_000 });
    await comeBack(friend, room);
    expect(seated(room)).toEqual(['owner', 'friend']);
    await friend.page.close();

    // The host's network fails while he looks on, and his browser loads the page again. He can leave all the time.
    host.line.cut();
    await expect(host.page.getByText('Reconnecting…')).toBeVisible();
    await menuOf(host.page).click({ trial: true });
    await host.page.reload();
    await expect(host.page.getByText('Joining Goblin Cellar…')).toBeVisible({ timeout: 60_000 });
    await menuOf(host.page).click({ trial: true });
    host.line.restore();
    await expect(playersIn(host.page)).toHaveText([/^owner/, /^friend/], { timeout: 60_000 });

    for (const page of [host.page, link]) await lobbyOf(page).getByRole('button', { name: 'Ready' }).click();
    await lobbyOf(host.page).getByRole('button', { name: 'Start' }).click();
    await expect.poll(() => room.state.epoch).not.toBe('');
    for (const page of [host.page, link]) await expect(lobbyOf(page)).toBeHidden();
    expect(seated(room)).toEqual(['owner', 'friend']);
  });
});

test('a game with its own lobby gets both players back, by the open page and by the code', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(async (room, harness) => {
    const [host, friend] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner', game),
      openPlayer(browser, baseURL, harness, room, 'friend', game),
    ]);
    for (const { page } of [host, friend]) await joinByCode(page);
    await expect.poll(() => seated(room)).toEqual(['owner', 'friend']);

    await lookAway(host, room);
    await expect.poll(() => names(friend.page)).toEqual(['friend']);
    await comeBack(host, room);
    // His game sees the friend arrive again, which is when a game sends its player's choices once more.
    await expect.poll(async () => (await tables(host.page)).slice(-2)).toEqual([['owner'], ['owner', 'friend']]);
    await expect.poll(() => names(friend.page)).toEqual(['owner', 'friend']);

    await lookAway(friend, room);
    await friend.page.close();
    friend.line.restore();
    const code = await friend.newPage();
    await joinByCode(code);
    await expect.poll(() => names(code)).toEqual(['owner', 'friend']);

    await startMatch(room, [host.page, code]);

    // The friend looks away once more and misses the end of this match. The next one has to run for him, too.
    await lookAway({ ...friend, page: code }, room, [host.page]);
    await inGame(host.page, ({ net }) => net.requestEnd());
    await expect.poll(() => room.state.epoch).toBe('');
    await comeBack({ ...friend, page: code }, room);
    await expect.poll(() => seated(room)).toEqual(['owner', 'friend']);
    await startMatch(room, [host.page, code]);
    await playsOn(code);
  });
});

test('a player who drops out of a match gets his seat back in time, and the other one can leave meanwhile', async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(
    async (room, harness) => {
      const [host, friend] = await Promise.all([
        openPlayer(browser, baseURL, harness, room, 'owner', game),
        openPlayer(browser, baseURL, harness, room, 'friend', game),
      ]);
      for (const { page } of [host, friend]) await joinByCode(page);
      await startMatch(room, [host.page, friend.page]);
      for (const { page } of [host, friend]) await playsOn(page);

      // Only his network breaks. The match stands still, and the host is asked whether to go on without him.
      friend.line.cut();
      await expect.poll(() => room.state.pausedAt).not.toBe(0);
      await expect(friend.page.getByText('Reconnecting…')).toBeVisible();
      const leave = host.page.getByRole('button', { name: 'Leave game' });
      await expect(host.page.getByText('Go on without friend?')).toBeVisible();
      await leave.click({ trial: true });
      friend.line.restore();
      await expect.poll(() => room.state.pausedAt).toBe(0);
      expect(seated(room)).toEqual(['owner', 'friend']);
      // Nobody presses Resume.
      for (const { page } of [host, friend]) await playsOn(page);

      // Then he switches to another app. His game stops at once, short of the tick at which all the others stop.
      await sleep(friend, room);
      friend.line.restore();
      await setHidden(friend.page, false);
      await expect.poll(() => room.state.matchPausedBy).toBe('');
      expect(seated(room)).toEqual(['owner', 'friend']);
      for (const { page } of [host, friend]) await playsOn(page);

      // He does it again. The host sees who is missing, and leaves.
      await setHidden(friend.page, true);
      await expect(host.page.getByText('Go on without friend?')).toBeVisible();
      friend.line.cut();
      await leave.click();
      await expect(host.page).toHaveURL(GAMES_PAGE);
      await expect.poll(() => seated(room)[0]).toBe('');

      // The friend finds the pause menu, which tells him what the room says under it.
      await setHidden(friend.page, false);
      const menu = friend.page.getByRole('dialog', { name: 'Paused' });
      await expect(menu.getByText('Reconnecting…')).toBeVisible();
      await room.disconnect();
      friend.line.restore();
      await expect(menu.getByText('Room ended')).toBeVisible();
      await menu.getByRole('button', { name: 'Leave game' }).click();
      await expect(friend.page).toHaveURL(GAMES_PAGE);
    },
    { seatReconnectSec: 6 },
  );
});
