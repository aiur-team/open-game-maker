import { gameFrame } from './blobs.mjs';

export { install, play, rematch } from './blobs.mjs';

/** From the title to the room screen through Play, Online, Blobs and the character. Only this path offers Blobs mode. */
async function toRoomScreen(page, url, character) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const frame = await gameFrame(page);
  const flow = frame.locator('#blobs-flow');
  const button = (name) => flow.getByRole('button', { name, exact: true });
  await button('Play').click();
  await button('Online').click();
  await button('Blobs').click();
  await frame.getByRole('button', { name: character, exact: true }).click();
  await frame.getByRole('button', { name: 'Ready', exact: true }).click();
  await button('Create room').waitFor();
  return button;
}

/** Seat both players through the game's own menus: the host creates a room and the guest types its code. */
export async function enter([host, guest], { url }) {
  const [create, join] = await Promise.all([toRoomScreen(host, url, 'Chud'), toRoomScreen(guest, url, 'Snivel')]);
  const [invite] = await Promise.all([
    host.waitForResponse(
      (response) => /\/rooms\/[^/]+\/invites$/u.test(new URL(response.url()).pathname) && response.status() === 201,
    ),
    create('Create room').click(),
  ]);
  const code = new URL((await invite.json()).url).pathname.split('/').at(-1);
  await join('Join room').click();
  await guest.getByRole('dialog').waitFor();
  await guest.keyboard.type(code);
  await guest.keyboard.press('Control+Enter');
}

/** Ready both players in the game's own lobby, then press Start once. */
export async function start(pages) {
  const frames = await Promise.all(pages.map(gameFrame));
  await Promise.all(
    frames.map(async (frame) => {
      await frame.locator('.lobby-seat').nth(1).waitFor();
      const own = frame.locator('.lobby-seat--local');
      /* The menu's pick must survive joining the room, or the match is Blocks. */
      await own.getByText(/ · Blobs$/u).waitFor({ timeout: 10_000 });
      /* A rematch keeps the players ready. */
      if (!(await frame.locator('.lobby-seat--local.lobby-seat--ready').isVisible()))
        await own.getByRole('button', { name: 'Ready up', exact: true }).click();
      await frame.locator('.lobby-seat--local.lobby-seat--ready').waitFor();
    }),
  );
  await frames[0].getByRole('button', { name: 'Start match', exact: true }).and(frames[0].locator(':enabled')).click();
  await Promise.all(frames.map((frame) => frame.locator('.lobby-seat').first().waitFor({ state: 'detached' })));
}
