import { gameFrame, seated, start as startInLobby } from './blobs.mjs';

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

/** Each player's blob, so every board has its own colour. */
const BLOBS = ['Chud', 'Snivel', 'Husk', 'Tilly'];

/** Seat these players through the game's own menus. Without a code the first one creates the room and shares its code. */
export async function enter(pages, { url, first = 0, code, share }) {
  const rooms = await Promise.all(pages.map((page, me) => toRoomScreen(page, url, BLOBS[first + me])));
  const joining = pages.map((page, me) => ({ page, button: rooms[me] }));
  if (!code) {
    const host = joining.shift();
    const [invite] = await Promise.all([
      host.page.waitForResponse(
        (response) => /\/rooms\/[^/]+\/invites$/u.test(new URL(response.url()).pathname) && response.status() === 201,
      ),
      host.button('Create room').click(),
    ]);
    code = new URL((await invite.json()).url).pathname.split('/').at(-1);
    await share?.(code);
  }
  for (const { page, button } of joining) {
    await button('Join room').click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.type(code);
    await page.keyboard.press('Control+Enter');
  }
}

/** The menu's pick must survive joining the room, or the match is Blocks. */
export async function start(pages, room) {
  await Promise.all(
    pages.map(async (page) => {
      await seated(page, room.players);
      const own = (await gameFrame(page)).locator('.lobby-seat--local');
      /* The card shows the pick as a picture whose button is named "Plays Blobs. Change to Blocks"; Blobs before
         2026-12-22 wrote it as a word. */
      await own
        .getByRole('button', { name: /^Plays Blobs/u })
        .or(own.getByText(/ · Blobs$/u))
        .waitFor({ timeout: 10_000 });
    }),
  );
  await startInLobby(pages, room);
}
