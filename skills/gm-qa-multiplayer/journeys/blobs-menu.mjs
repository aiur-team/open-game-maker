import { gameFrame } from './blobs.mjs';

export { install, play, rematch } from './blobs.mjs';

/** The game at its title. An account that left a solo game comes back to it paused, and Restart leads to the title. */
async function toTitle(page) {
  const restart = page.getByRole('button', { name: 'Restart', exact: true });
  for (const until = Date.now() + 90_000; Date.now() < until; await page.waitForTimeout(250)) {
    const frame = await gameFrame(page).catch(() => undefined);
    const play = frame?.locator('#blobs-flow').getByRole('button', { name: 'Play', exact: true });
    if (await play?.isVisible().catch(() => false)) return frame;
    if (await restart.isVisible()) await restart.click({ timeout: 2000 }).catch(() => undefined);
  }
  throw new Error('the title never showed');
}

/** From the title to the room screen through Play, Online, Blobs and the character. Only this path offers Blobs mode. */
async function toRoomScreen(page, url, character) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const frame = await toTitle(page);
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
/* Players on another machine take their own time to load, join and ready up. */
const OTHERS = { timeout: 5 * 60_000 };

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

/** Ready these players in the game's own lobby once everyone is there. The host then presses Start once. */
export async function start(pages, { players = pages.length, host = true } = {}) {
  const frames = await Promise.all(pages.map(gameFrame));
  await Promise.all(
    frames.map(async (frame) => {
      await frame
        .locator('.lobby-seat')
        .nth(players - 1)
        .waitFor(OTHERS);
      const own = frame.locator('.lobby-seat--local');
      /* The menu's pick must survive joining the room, or the match is Blocks. The card shows it as a picture whose
         button is named "Plays Blobs. Change to Blocks"; Blobs before 2026-12-22 wrote it as a word. */
      await own
        .getByRole('button', { name: /^Plays Blobs/u })
        .or(own.getByText(/ · Blobs$/u))
        .waitFor({ timeout: 10_000 });
      /* A rematch keeps the players ready. */
      if (!(await frame.locator('.lobby-seat--local.lobby-seat--ready').isVisible()))
        await own.getByRole('button', { name: 'Ready up', exact: true }).click();
      await frame.locator('.lobby-seat--local.lobby-seat--ready').waitFor();
    }),
  );
  if (host) {
    const ready = frames[0]
      .getByRole('button', { name: 'Start match', exact: true })
      .and(frames[0].locator(':enabled'));
    await ready.click(OTHERS);
  }
  await Promise.all(
    frames.map((frame) =>
      frame
        .locator('.lobby-seat')
        .first()
        .waitFor({ state: 'detached', ...OTHERS }),
    ),
  );
}
