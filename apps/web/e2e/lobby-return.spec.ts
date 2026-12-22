import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { expect, test, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { defaultTimings, joinOptions, newRoom, startHarness } from '../../../services/rooms/test/helpers';
import { installAuthRoutes } from './fixtures/auth-routes';
import { launchArgs } from './support/gpu';
import { buildId, installGameApi } from './support/mock-game-api';
import { gameFrame, setHidden } from './support/visibility';

/*
 * A host opens a room on his phone, sends the invitation from another app and comes back two minutes later. By then the
 * phone has put the page to sleep and its connection is gone, as is his seat's rejoin window (#3857).
 */
test.use({
  serviceWorkers: 'block',
  launchOptions: {
    args: [...launchArgs(), '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  },
});
test.describe.configure({ timeout: 240_000 });

type Harness = Awaited<ReturnType<typeof startHarness>>;
type Room = Awaited<ReturnType<typeof newRoom>>;
type Player = Awaited<ReturnType<typeof openPlayer>>;
type SdkGame = {
  clock: { tick: number };
  net: {
    seats: readonly { seat: number; name: string }[];
    epoch: string;
    joinRoom(invite: string): Promise<void>;
    setReady(ready: boolean): void;
    requestStart(): void;
    requestEnd(): void;
    onSeats(callback: (seats: SdkGame['net']['seats']) => void): () => void;
  };
};
type GameWindow = Window & { __pauseFixture?: SdkGame; tables?: string[][] };

const pin = { gameId: 'game', branchId: 'main', buildId };
const seated = (room: Room) => [...room.state.seats].map(({ userId, forfeited }) => (forfeited ? '' : userId));
const lobbyOf = (page: Page) => page.getByRole('region', { name: 'Goblin Cellar room' });
const playersIn = (page: Page) => lobbyOf(page).getByRole('listitem');
const menuOf = (page: Page) => page.getByRole('button', { name: 'Menu' });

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
    for (const { page } of [host, friend]) await page.goto('/join/invite-1?test');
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
    await lookAway({ ...friend, page: code }, room);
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
  await withRoom(async (room, harness) => {
    const [host, friend] = await Promise.all([
      openPlayer(browser, baseURL, harness, room, 'owner', game),
      openPlayer(browser, baseURL, harness, room, 'friend', game),
    ]);
    for (const { page } of [host, friend]) await joinByCode(page);
    await startMatch(room, [host.page, friend.page]);
    for (const { page } of [host, friend]) await playsOn(page);

    // Only his network breaks. The match stands still, and the host looks into the menu.
    friend.line.cut();
    await expect.poll(() => room.state.pausedAt).not.toBe(0);
    await expect(friend.page.getByText('Reconnecting…')).toBeVisible();
    const leave = host.page.getByRole('button', { name: 'Leave game' });
    await menuOf(host.page).click();
    await expect(host.page.getByText(/^Waiting for friend, \d+ seconds$/u)).toBeVisible();
    await leave.click({ trial: true });
    friend.line.restore();
    await expect.poll(() => room.state.pausedAt).toBe(0);
    expect(seated(room)).toEqual(['owner', 'friend']);
    await host.page.getByRole('button', { name: 'Resume' }).click();
    for (const { page } of [host, friend]) await playsOn(page);

    // Then he switches to another app. His game stops at once, short of the tick at which all the others stop.
    await sleep(friend, room);
    await comeBack(friend, room);
    expect(seated(room)).toEqual(['owner', 'friend']);
    for (const { page } of [host, friend]) await playsOn(page);

    // He does it again. The host sees who paused, and leaves.
    await setHidden(friend.page, true);
    for (const { page } of [host, friend]) await expect(page.getByText('Paused by friend')).toBeVisible();
    friend.line.cut();
    await expect(host.page.getByText(/^Waiting for friend, \d+ seconds$/u)).toBeVisible();
    await leave.click();
    await expect(host.page).toHaveURL(/\/all$/u);
    await expect.poll(() => seated(room)[0]).toBe('');

    // The friend finds the pause menu, which tells him what the room says under it.
    await setHidden(friend.page, false);
    const menu = friend.page.getByRole('dialog', { name: 'Paused' });
    await expect(menu.getByText('Reconnecting…')).toBeVisible();
    await room.disconnect();
    friend.line.restore();
    await expect(menu.getByText('Room ended')).toBeVisible();
    await menu.getByRole('button', { name: 'Leave game' }).click();
    await expect(friend.page).toHaveURL(/\/all$/u);
  }, 6);
});

/** In the game's own lobby: both ready, and the first of them starts. */
async function startMatch(room: Room, pages: readonly Page[]): Promise<void> {
  for (const page of pages) await inGame(page, ({ net }) => net.setReady(true));
  await expect.poll(() => [...room.state.seats].every(({ ready }) => ready)).toBe(true);
  await inGame(pages[0]!, ({ net }) => net.requestStart());
  await expect.poll(() => room.state.epoch).not.toBe('');
  for (const page of pages) await expect.poll(() => inGame(page, ({ net }) => net.epoch)).toBe(room.state.epoch);
}

/** The match goes on in this page. */
async function playsOn(page: Page): Promise<void> {
  const tick = (await inGame(page, ({ clock }) => clock.tick))!;
  await expect.poll(() => inGame(page, ({ clock }) => clock.tick)).toBeGreaterThan(tick + 30);
}

/** One second stands for the time that a seat waits. The pages' own clocks jump over the two minutes. */
async function withRoom(run: (room: Room, harness: Harness) => Promise<void>, seatReconnectSec = 1): Promise<void> {
  const harness = await startHarness({ timings: { ...defaultTimings, seatReconnectSec } });
  try {
    const room = await newRoom(harness.testServer, {
      ...pin,
      protocol: 2,
      mode: 'per-seat',
      initialPhase: 'playing',
      maxPlayers: 2,
    });
    await run(room, harness);
  } finally {
    await harness.testServer.shutdown();
  }
}

/** A player's own line to the room server. Cut, it breaks without a goodbye and lets nothing through any more. */
async function openLine(port: number) {
  const sockets = new Set<Socket>();
  let broken = false;
  const server = createServer((page) => {
    const room = connect(port, '127.0.0.1');
    for (const [from, to] of [
      [page, room],
      [room, page],
    ] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy()).on('close', () => (sockets.delete(from), to.destroy()));
      from.pipe(to);
    }
    if (broken) page.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    isBroken: () => broken,
    cut: () => {
      broken = true;
      for (const socket of sockets) socket.destroy();
    },
    restore: () => {
      broken = false;
    },
    close: () => server.close(),
  };
}

async function openPlayer(
  browser: Browser,
  baseURL: string | undefined,
  harness: Harness,
  room: Room,
  userId: 'owner' | 'friend',
  game?: Buffer,
) {
  const line = await openLine((harness.gameServer.transport.server!.address() as AddressInfo).port);
  const context = await browser.newContext({ baseURL });
  const newPage = async () => {
    const page = await context.newPage();
    await page.clock.install();
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    if (game) await serveSdkGame(page, game);
    for (const path of ['join/invite-1*', 'join/0123*', 'rooms/*/grant']) {
      await page.route(`**/api/v1/${path}`, async (route) => {
        if (line.isBroken()) return route.abort('internetdisconnected');
        const { grant } = await joinOptions(room, userId, userId === 'owner' ? 'owner' : 'player');
        await route.fulfill({ json: { roomId: room.roomId, grant, pin, roomsUrl: line.url, initialPhase: 'playing' } });
      });
    }
    return page;
  };
  return { userId, line, newPage, page: await newPage() };
}

/** Two minutes in another app, with the page asleep. In a page that stays awake all that time every retry fails. */
async function lookAway({ page, line, userId }: Player, room: Room): Promise<void> {
  await setHidden(page, true);
  // A match stops for everybody first.
  if (room.state.epoch !== '') await expect.poll(() => room.state.pausedAt).not.toBe(0);
  line.cut();
  await expect.poll(() => seated(room)).not.toContain(userId);
  for (let passed = 0; passed < 120; passed += 10) await page.clock.fastForward(10_000);
}

/** A few seconds in another app, on a phone: its page draws no frame and runs no timer, and loses its connection. */
async function sleep({ page, line }: Player, room: Room): Promise<void> {
  const since = Date.now();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await setHidden(page, true);
  await expect.poll(() => room.state.pausedAt).not.toBe(0);
  line.cut();
  await expect.poll(() => [...room.state.seats].every(({ connected }) => connected)).toBe(false);
  await page.clock.fastForward(Date.now() - since);
  await page.clock.resume();
}

async function comeBack({ page, line }: Player, room: Room): Promise<void> {
  line.restore();
  await setHidden(page, false);
  // A game that lost its player waits in the pause menu, which only a connected room lets go. Then it counts down.
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => room.state.matchPausedBy).toBe('');
}

async function buildSdkGame(): Promise<Buffer> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/per-seat-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  });
  return Buffer.from(result.outputFiles[0]!.contents);
}

async function serveSdkGame(page: Page, game: Buffer): Promise<void> {
  const files = {
    'index.html': ['text/html', '<html><body><script type="module" src="./game.js"></script></body></html>'],
    'game.js': ['text/javascript', game],
  } as const;
  for (const [name, [type, body]] of Object.entries(files)) {
    await page.route(`**/api/v1/artifacts/bytes/game/**/${name}*`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
        body,
      }),
    );
  }
}

/** Opens the game itself and enters the room's code there, without the app's room panel. */
async function joinByCode(page: Page): Promise<void> {
  await page.goto('/g/game?mode=play&test');
  await expect.poll(() => inGame(page, ({ net }) => Array.isArray(net.seats)), { timeout: 60_000 }).toBe(true);
  await inGame(page, async ({ net }) => {
    const seen: string[][] = ((window as GameWindow).tables = []);
    net.onSeats((seats) => seen.push(seats.map(({ name }) => name).filter(Boolean)));
    await net.joinRoom('0123');
  });
  await expect(lobbyOf(page)).toBeHidden();
}

const names = (page: Page) => inGame(page, ({ net }) => net.seats.map(({ name }) => name).filter(Boolean));
const tables = async (page: Page) => (await gameFrame(page)?.evaluate(() => (window as GameWindow).tables)) ?? [];

async function inGame<T>(page: Page, use: (game: SdkGame) => T | Promise<T>): Promise<T | undefined> {
  const frame = gameFrame(page);
  const game = await frame?.evaluateHandle(() => (window as GameWindow).__pauseFixture).catch(() => undefined);
  if (!frame || !(await game?.evaluate((loaded) => loaded !== undefined))) return undefined;
  return (await frame.evaluate(use as never, game)) as T;
}
