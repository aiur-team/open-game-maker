import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { expect, type Browser, type Page } from '@playwright/test';
import { build } from 'esbuild';

import { defaultTimings, joinOptions, newRoom, startHarness } from '../../../../services/rooms/test/helpers';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { launchArgs } from './gpu';
import { buildId, installGameApi } from './mock-game-api';
import { gameFrame, setHidden } from './visibility';

/* Real pages of the app in a room of the real room server, each on a line of its own that a test can cut. */

/** Pages that keep playing while another one is in front of them. */
export const roomPages = {
  serviceWorkers: 'block' as const,
  launchOptions: {
    args: [...launchArgs(), '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  },
};

type Harness = Awaited<ReturnType<typeof startHarness>>;
export type Room = Awaited<ReturnType<typeof newRoom>>;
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
export const seated = (room: Room) => [...room.state.seats].map(({ userId, forfeited }) => (forfeited ? '' : userId));
export const lobbyOf = (page: Page) => page.getByRole('region', { name: 'Goblin Cellar room' });
export const playersIn = (page: Page) => lobbyOf(page).getByRole('listitem');
export const menuOf = (page: Page) => page.getByRole('button', { name: 'Menu' });

/** In the game's own lobby: both ready, and the first of them starts. */
export async function startMatch(room: Room, pages: readonly Page[]): Promise<void> {
  for (const page of pages) await inGame(page, ({ net }) => net.setReady(true));
  await expect.poll(() => [...room.state.seats].every(({ userId, ready }) => ready || !userId)).toBe(true);
  await inGame(pages[0]!, ({ net }) => net.requestStart());
  await expect.poll(() => room.state.epoch).not.toBe('');
  for (const page of pages) await expect.poll(() => inGame(page, ({ net }) => net.epoch)).toBe(room.state.epoch);
}

/** The match goes on in this page. */
export async function playsOn(page: Page, ticks = 30): Promise<void> {
  const tick = (await inGame(page, ({ clock }) => clock.tick))!;
  await expect.poll(() => inGame(page, ({ clock }) => clock.tick)).toBeGreaterThan(tick + ticks);
}

/** What a failed test needs to say: a player who never arrives can be stuck in the page, on the line or in the room. */
const watched = new Map<Room, (() => Promise<string>)[]>();

function watch(room: Room, userId: string, page: Page): void {
  const events: string[] = [];
  const note = (event: string) => events.push(event.slice(0, 200));
  page.on('websocket', (socket) => {
    note('line opened');
    socket.on('close', () => note('line closed')).on('socketerror', (error) => note(`line failed: ${error}`));
  });
  page.on('pageerror', (error) => note(`error: ${error.message}`));
  page.on('requestfailed', (request) =>
    note(`failed: ${new URL(request.url()).pathname} ${request.failure()?.errorText ?? ''}`),
  );
  watched.get(room)?.push(async () => {
    if (page.isClosed()) return `${userId}: page closed`;
    const text = await page
      .locator('body')
      .innerText({ timeout: 2_000 })
      .catch(() => '(no answer)');
    const shown = text.replace(/\s+/g, ' ').slice(0, 300);
    return `${userId}: ${new URL(page.url()).pathname} shows "${shown}"; ${events.slice(-20).join(', ')}`;
  });
}

async function describeRoom(room: Room): Promise<string> {
  const seats = [...room.state.seats].map(
    ({ userId, connected, forfeited }) =>
      `${userId || '-'}${connected ? ' connected' : ''}${forfeited ? ' forfeited' : ''}`,
  );
  const pages = await Promise.all((watched.get(room) ?? []).map((describe) => describe()));
  return [`room seats: ${seats.join(' | ')}; connections: ${room.clients.length}`, ...pages].join('\n');
}

/** One second stands for the time that a seat waits. The pages' own clocks jump over the two minutes. */
export async function withRoom(
  run: (room: Room, harness: Harness) => Promise<void>,
  {
    maxPlayers = 2,
    seatReconnectSec = 1,
    seatSilentSec = defaultTimings.seatSilentSec,
    seatLateSec = defaultTimings.seatLateSec,
    initialPhase = 'playing',
  }: {
    maxPlayers?: number;
    seatReconnectSec?: number;
    seatSilentSec?: number;
    seatLateSec?: number;
    initialPhase?: 'playing' | 'editing';
  } = {},
): Promise<void> {
  const harness = await startHarness({ timings: { ...defaultTimings, seatReconnectSec, seatSilentSec, seatLateSec } });
  try {
    const room = await newRoom(harness.testServer, {
      ...pin,
      protocol: 2,
      mode: 'per-seat',
      initialPhase,
      maxPlayers,
    });
    watched.set(room, []);
    try {
      await run(room, harness);
    } catch (error) {
      console.error(`[room test] ${await describeRoom(room)}`);
      throw error;
    } finally {
      watched.delete(room);
    }
  } finally {
    await harness.testServer.shutdown();
  }
}

/**
 * A player's own line to the room server. Cut, it breaks without a goodbye and lets nothing through any more. Stalled,
 * it stays open and holds everything until it flows again. Slow, everything takes that much longer, still in order.
 */
async function openLine(port: number) {
  const sockets = new Set<Socket>();
  let broken = false;
  let stalled = false;
  let delayMs = 0;
  const server = createServer((page) => {
    const room = connect(port, '127.0.0.1');
    for (const [from, to] of [
      [page, room],
      [room, page],
    ] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy()).on('close', () => (sockets.delete(from), to.destroy()));
      let lastAt = 0;
      from.on('data', (chunk: Buffer) => {
        // Never earlier than the chunk before it: a shorter delay must not reorder the bytes.
        lastAt = Math.max(Date.now() + delayMs, lastAt);
        setTimeout(() => to.writable && to.write(chunk), lastAt - Date.now());
      });
      if (stalled) from.pause();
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
    stall: () => {
      stalled = true;
      for (const socket of sockets) socket.pause();
    },
    flow: () => {
      stalled = false;
      for (const socket of sockets) socket.resume();
    },
    slow: (ms: number) => {
      delayMs = ms;
    },
    close: () => server.close(),
  };
}

export async function openPlayer(
  browser: Browser,
  baseURL: string | undefined,
  harness: Harness,
  room: Room,
  userId: string,
  game?: Buffer,
  initialPhase: 'playing' | 'editing' = 'playing',
) {
  const line = await openLine((harness.gameServer.transport.server!.address() as AddressInfo).port);
  const context = await browser.newContext({ baseURL });
  const newPage = async () => {
    const page = await context.newPage();
    watch(room, userId, page);
    await page.clock.install();
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    if (game) await serveSdkGame(page, game);
    for (const path of ['join/invite-1*', 'join/0123*', 'rooms/*/grant']) {
      await page.route(`**/api/v1/${path}`, async (route) => {
        if (line.isBroken()) return route.abort('internetdisconnected');
        const { grant } = await joinOptions(room, userId, userId === 'owner' ? 'owner' : 'player');
        await route.fulfill({ json: { roomId: room.roomId, grant, pin, roomsUrl: line.url, initialPhase } });
      });
    }
    return page;
  };
  return { userId, line, newPage, page: await newPage() };
}

/**
 * Two minutes in another app, with the page asleep. In a page that stays awake all that time every retry fails. A match
 * waits for him until all the `others` in it have ticked their own box to go on without him.
 */
export async function lookAway(
  { page, line, userId }: Player,
  room: Room,
  others: readonly Page[] = [],
): Promise<void> {
  await setHidden(page, true);
  // A match stops for everybody first.
  if (room.state.epoch !== '') await expect.poll(() => room.state.pausedAt).not.toBe(0);
  line.cut();
  // A page whose clock has jumped may open its box too early, and the room refuses that tick.
  const opens = Date.now() + 10_500;
  if (others.length > 0) await expect.poll(() => Date.now()).toBeGreaterThan(opens);
  // A click: the room answers before the box shows the tick, and with the last one the question goes away.
  for (const other of others) await other.locator('.away-vote input:enabled').click({ timeout: 30_000 });
  await expect.poll(() => seated(room)).not.toContain(userId);
  for (let passed = 0; passed < 120; passed += 10) await page.clock.fastForward(10_000);
}

/** A few seconds in another app, on a phone: its page draws no frame and runs no timer, and loses its connection. */
export async function sleep({ page, line }: Player, room: Room): Promise<void> {
  const since = Date.now();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await setHidden(page, true);
  await expect.poll(() => room.state.pausedAt).not.toBe(0);
  line.cut();
  await expect.poll(() => [...room.state.seats].every(({ connected }) => connected)).toBe(false);
  await page.clock.fastForward(Date.now() - since);
  await page.clock.resume();
}

export async function comeBack({ page, line }: Player, room: Room): Promise<void> {
  line.restore();
  await setHidden(page, false);
  // A game that lost its player waits in the pause menu, which only a connected room lets go. Then it counts down.
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => room.state.matchPausedBy).toBe('');
}

export async function buildSdkGame(): Promise<Buffer> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../fixtures/per-seat-game.ts', import.meta.url))],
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
export async function joinByCode(page: Page): Promise<void> {
  await page.goto('/g/game?mode=play&test');
  await expect.poll(() => inGame(page, ({ net }) => Array.isArray(net.seats)), { timeout: 60_000 }).toBe(true);
  await inGame(page, async ({ net }) => {
    const seen: string[][] = ((window as GameWindow).tables = []);
    net.onSeats((seats) => seen.push(seats.map(({ name }) => name).filter(Boolean)));
    await net.joinRoom('0123');
  });
  await expect(lobbyOf(page)).toBeHidden();
}

export const names = (page: Page) => inGame(page, ({ net }) => net.seats.map(({ name }) => name).filter(Boolean));
export const tables = async (page: Page) =>
  (await gameFrame(page)?.evaluate(() => (window as GameWindow).tables)) ?? [];

export async function inGame<T>(page: Page, use: (game: SdkGame) => T | Promise<T>): Promise<T | undefined> {
  const frame = gameFrame(page);
  const game = await frame?.evaluateHandle(() => (window as GameWindow).__pauseFixture).catch(() => undefined);
  if (!frame || !(await game?.evaluate((loaded) => loaded !== undefined))) return undefined;
  return (await frame.evaluate(use as never, game)) as T;
}
