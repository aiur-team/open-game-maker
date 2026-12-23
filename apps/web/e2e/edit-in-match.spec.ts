import { expect, test } from '@playwright/test';

import {
  buildSdkGame,
  inGame,
  joinByCode,
  menuOf,
  openPlayer,
  playsOn,
  roomPages,
  startMatch,
  withRoom,
} from './support/room-players';

/*
 * Edit took the host and every friend's page out of a running match. The match stayed open with nobody in it, so nobody
 * could start the next one either (#3992).
 */
test.use(roomPages);
test.describe.configure({ timeout: 180_000 });

test('the host can edit again when the match with his friend is over', async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one browser covers the shared room');
  const game = await buildSdkGame();
  await withRoom(async (room, harness) => {
    const [host, guest] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner', game),
      openPlayer(browser, baseURL, harness, room, 'guest', game),
    ]);
    for (const { page } of [host, guest]) await joinByCode(page);
    await startMatch(room, [host.page, guest.page]);

    await menuOf(host.page).click();
    const edit = host.page.getByRole('button', { name: /^Edit/u });
    await expect(edit).toHaveAccessibleName('Edit, after the match');
    await expect(edit).toBeDisabled();
    await expect.poll(() => room.state.matchPausedBy).toBe('owner');
    await host.page.getByRole('button', { name: 'Resume' }).click();
    await expect.poll(() => room.state.matchPausedBy).toBe('');
    for (const { page } of [host, guest]) await playsOn(page);

    await inGame(host.page, ({ net }) => net.requestEnd());
    await expect.poll(() => room.state.epoch).toBe('');
    await menuOf(host.page).click();
    await expect(edit).toHaveAccessibleName('Edit');
    await expect(edit).toBeEnabled();
  });
});
