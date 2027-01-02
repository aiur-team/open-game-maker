import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* A friend who opens the invitation twice has two pages on one seat, and looks at one of them (#3988). */
let harness: Harness;

beforeAll(async () => {
  harness = await startHarness();
});
afterEach(async () => {
  await harness.testServer.cleanup();
});
afterAll(async () => {
  await harness.testServer.shutdown();
});

type Page = Awaited<ReturnType<typeof open>>;
type Stop = { epoch: string; tick: number };

/** How long the app needs to put its own pause over a page that has just opened. */
const HOLD_MS = 150;
/** Longer than an ordinary pause waits for a hidden page to say that he is away. */
const SETTLED_MS = 400;

/** A page as the app and the game's SDK behave. While nobody looks at it, it draws no frame, so its game stands still. */
async function open(room: GameRoom, userId: string) {
  const page = await connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
  const openedDuringMatch = room.state.epoch !== '';
  const openedAt = Date.now();
  const stops: Stop[] = [];
  let draws = true;
  let alive = true;
  let tick = openedDuringMatch ? 0 : 20;
  let target: Stop | undefined;
  let held = false;
  let runsPast = 0;
  /* The app's ping: a page that is silent for longer is gone (#4008). */
  const ping = setInterval(() => alive && page.connection.isOpen && page.send('ping', { c: 1 }), 500);
  page.onLeave(() => clearInterval(ping));
  const reach = () => {
    if (!target || (tick < target.tick && (!draws || held))) return;
    tick = Math.max(tick, target.tick);
    held = true;
    page.send(tick === target.tick ? 'net.pause.ack' : 'net.pause.late', target);
  };
  page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
    if (alive) page.send('net.pause.position', { epoch, tick });
  });
  page.onMessage('net.pause.prepare', (stop: Stop) => {
    /* The app puts its pause over a page that opens during a match, and the game's clock then waits for the next call. */
    if (openedDuringMatch && Date.now() - openedAt < HOLD_MS) return;
    stops.push(stop);
    target = stop;
    reach();
  });
  /* A plain pause holds the game wherever it is, and a resume makes it forget where it had to stop. */
  page.onMessage('net.pause', () => {
    target = undefined;
    held = true;
  });
  page.onMessage('net.resume', (stop: Stop) => {
    if (tick < stop.tick) runsPast = stop.tick + 5;
    target = undefined;
    held = false;
  });
  return Object.assign(page, {
    stops,
    /** Another tab, another app, the phone locked: the app asks for an ordinary pause and says then that he is away. */
    hide() {
      draws = false;
      page.send('match.pause.request', {});
      page.send('match.pause.request', { away: true });
    },
    show() {
      draws = true;
      tick = Math.max(tick, runsPast);
      reach();
    },
    /** The game hangs and the page says nothing about it. */
    hang() {
      draws = false;
    },
    /** His network has changed: nothing comes from here any more, but the room only finds out when it closes. */
    die() {
      draws = alive = false;
    },
    menu: () => page.send('match.pause.request', {}),
    resume: () => page.send('match.resume.request', {}),
    ready: () => page.send('net.ready', { ready: true }),
  });
}

async function lobby(overrides: Partial<GameRoomOptions> = {}) {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 500,
    timings: { seatReconnectSec: 5 },
    ...overrides,
  });
  const host = await open(room, 'owner');
  const cards = vi.fn();
  host.onMessage('match.pause', cards);
  return { room, host, cards, friend: () => [...room.state.seats].find(({ userId }) => userId === 'friend')! };
}

/** Everybody is ready and the host presses Start. Returns when the match is under way. */
async function start(room: GameRoom, host: Page, ...friends: Page[]): Promise<void> {
  for (const page of [host, ...friends]) page.ready();
  await waitFor(() => [...room.state.seats].every((seat) => seat.userId === '' || seat.ready), 'everybody ready');
  host.send('net.start.request', {});
  await waitFor(() => room.state.epoch !== '', 'match started');
  await waitFor(() => Date.now() > room.state.startAt + 100, 'match under way', 2_000);
}

const paused = async (room: GameRoom, by: string) => {
  await waitFor(() => room.state.matchPausedBy === by, `paused by ${by}`);
  await waitFor(() => room.state.pausedAt !== 0, 'match held');
};
/** The countdown of three seconds starts once every page that counts has stopped at the common tick. */
const goesOn = (room: GameRoom) => waitFor(() => room.state.matchResumeAt > 0, 'countdown', 3_000);

describe('a friend who has opened the link twice', () => {
  it('plays on the newer page, and the older one behind it neither stops the match nor holds it', async () => {
    const { room, host, cards } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    await sleep(SETTLED_MS);
    expect(cards).not.toHaveBeenCalled();

    link.menu();
    await paused(room, 'friend');
    link.resume();
    await goesOn(room);
    await waitFor(() => room.state.matchPausedBy === '' && room.state.pausedAt === 0, 'match goes on', 4_500);
  });

  it('keeps his place when the older page has missed the tick where a match stops', async () => {
    const { room, host, friend } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    host.menu();
    await paused(room, 'owner');
    await waitFor(() => link.stops.length > 0, 'page told');
    old.send('net.pause.late', link.stops[0]);
    await sleep(100);
    expect(friend().connected).toBe(true);
    host.resume();
    await goesOn(room);
  });

  it('goes on with a match on the link he opens in the middle of it', async () => {
    const { room, host } = await lobby();
    const old = await open(room, 'friend');
    await start(room, host, old);
    old.hide();
    await paused(room, 'friend');
    const link = await open(room, 'friend');
    await sleep(HOLD_MS);
    const told = host.stops.length;
    link.resume();
    await goesOn(room);
    /* Only his new page heard again where the match stops. The host's game stands there already. */
    expect(host.stops).toHaveLength(told);
  });

  it('goes on with a match on the link he opens during a countdown that somebody breaks off', async () => {
    const { room, host } = await lobby();
    const first = await open(room, 'friend');
    await start(room, host, first);
    host.menu();
    await paused(room, 'owner');
    host.resume();
    await goesOn(room);
    await open(room, 'friend');
    await sleep(1_000);
    host.hide();
    await waitFor(() => room.state.matchResumeAt === 0, 'countdown broken off');
    host.show();
    host.resume();
    await goesOn(room);
  });
});

describe('a friend who leaves or closes one of his two pages', () => {
  it.each(['newer', 'older'] as const)('is away once he has left both, and comes back on the %s one', async (which) => {
    const { room, host } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    await sleep(60);
    link.hide();
    await paused(room, 'friend');
    host.resume();
    await sleep(200);
    expect(room.state.matchResumeAt).toBe(0);

    const back = which === 'newer' ? link : old;
    back.show();
    back.resume();
    await goesOn(room);
  });

  it('goes on with the older page when he goes back to it during the countdown', async () => {
    const { room, host, friend } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    link.menu();
    await paused(room, 'friend');
    await sleep(60);
    link.resume();
    await goesOn(room);
    await sleep(1_000);
    old.show();
    link.hide();
    await waitFor(() => room.state.matchResumeAt === 0, 'countdown broken off');
    old.resume();
    await goesOn(room);
    expect(friend().connected).toBe(true);
    await waitFor(() => room.state.matchPausedBy === '' && room.state.pausedAt === 0, 'match goes on', 4_500);
  });

  it('plays on when he closes the older page', async () => {
    const { room, host, cards } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    await old.leave(false);
    await sleep(SETTLED_MS);
    expect(cards).not.toHaveBeenCalled();
  });

  it('starts a match without a pause on the older page, once he is back there and presses Ready', async () => {
    const { room, host, cards } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    old.hide();
    await sleep(SETTLED_MS);
    old.show();
    old.ready();
    await waitFor(() => room.state.seats[1].ready, 'friend ready');
    link.hide();
    await sleep(60);
    await start(room, host, old);
    await sleep(100);
    expect(cards).not.toHaveBeenCalled();
  });

  it('is away when he closes the page he plays on, until he resumes on the older one', async () => {
    const { room, host } = await lobby();
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    await sleep(SETTLED_MS);
    expect(room.state.matchPausedBy).toBe('');
    await link.leave(false);
    await paused(room, 'friend');
    old.show();
    old.resume();
    await goesOn(room);
  });
});

describe('a friend whose old connection is dead, but still open', () => {
  it('is away from the match as soon as it closes, if he left his new page meanwhile', async () => {
    const { room, host, friend } = await lobby();
    const dead = await open(room, 'friend');
    await start(room, host, dead);
    dead.die();
    const page = await open(room, 'friend');
    page.hide();
    await sleep(SETTLED_MS);
    await dead.leave(false);
    await paused(room, 'friend');
    expect(friend().connected).toBe(true);
    page.show();
    page.resume();
    await goesOn(room);
  });

  it('starts the next match paused, if he left his new page in the lobby', async () => {
    const { room, host } = await lobby();
    const dead = await open(room, 'friend');
    dead.die();
    const page = await open(room, 'friend');
    page.ready();
    await waitFor(() => room.state.seats[1].ready, 'friend ready');
    page.hide();
    await sleep(SETTLED_MS);
    await dead.leave(false);
    await sleep(60);
    host.ready();
    await waitFor(() => room.state.seats[0].ready, 'host ready');
    host.send('net.start.request', {});
    await waitFor(() => room.state.epoch !== '', 'match started');
    await waitFor(() => room.state.pausedAt !== 0, 'match held', 2_000);
    expect(room.state.matchPausedBy).toBe('friend');
  });

  it.each([
    ['stops', 'die'],
    ['goes on', 'hang'],
  ] as const)('is no longer waited for when a match %s', async (_what, breaks) => {
    const { room, host } = await lobby();
    const dead = await open(room, 'friend');
    const page = await open(room, 'friend');
    await start(room, host, page);
    dead[breaks]();
    host.menu();
    await waitFor(() => room.state.matchPausedBy === 'owner', 'paused by the host');
    host.resume();
    // He plays on the other page, so the match does not even wait until this one is closed (#4008).
    await goesOn(room);
    await dead.leave(false);
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on', 4_500);
  });
});

describe('a player the match cannot wait for', () => {
  it('loses all his pages at once when the one he uses never stops', async () => {
    const { room, host, friend } = await lobby({ timings: { seatReconnectSec: 1 } });
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    old.hide();
    link.hang();
    await sleep(60);
    host.menu();
    const goes = (page: Page) => new Promise<number>((done) => page.onLeave(() => done(Date.now())));
    const [first, second] = await Promise.all([goes(link), goes(old)]);
    /* A round of its own for the older page would hold the others for another second. */
    expect(Math.abs(first - second)).toBeLessThan(500);
    await waitFor(() => friend().forfeited, 'his place given up', 2_000);
  });

  it('does not count as away while the room sends him out', async () => {
    const { room, host, cards, friend } = await lobby();
    const used = await open(room, 'friend');
    const other = await open(room, 'friend');
    await start(room, host, used);
    other.hide();
    await sleep(SETTLED_MS);
    /* A tab in the background takes its time to close. */
    const slow = room.clients.at(-1)!.ref as unknown as { pause(): void; resume(): void };
    slow.pause();
    host.send('kick', { userId: 'friend' });
    await waitFor(() => room.clients.length === 2, 'the page he uses closed');
    await sleep(60);
    slow.resume();
    await waitFor(() => friend().forfeited, 'friend sent out');
    expect(cards).not.toHaveBeenCalled();
  });

  it('does not pause a match in which his place is given up meanwhile', async () => {
    const { room, host, cards, friend } = await lobby();
    await open(room, 'friend');
    const link = await open(room, 'friend');
    await start(room, host, link);
    link.menu();
    await sleep(60);
    friend().forfeited = true;
    await sleep(SETTLED_MS);
    expect(cards).not.toHaveBeenCalled();
  });
});

/* As before this change: guards what must stay. */
describe('a player with one page', () => {
  it('hears once that the match goes on, and once that a countdown breaks off', async () => {
    const { room, host } = await lobby();
    const page = await open(room, 'friend');
    await start(room, host, page);
    const heard = [host, page].map((each) => {
      const messages: [string, object][] = [];
      for (const type of ['net.pause', 'net.resume'])
        each.onMessage(type, (told: object) => messages.push([type, told]));
      return messages;
    });
    host.menu();
    await paused(room, 'owner');
    await sleep(100);
    host.resume();
    await goesOn(room);
    const first = room.state.matchResumeAt;
    page.hide();
    await waitFor(() => room.state.matchResumeAt === 0, 'countdown broken off');
    page.show();
    page.resume();
    await goesOn(room);
    const second = room.state.matchResumeAt;
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on', 4_500);
    await sleep(100);
    for (const messages of heard) {
      expect(messages).toMatchObject([
        ['net.resume', { at: first }],
        ['net.pause', {}],
        ['net.resume', { at: second }],
      ]);
    }
  });

  it.each(['menu', 'hide'] as const)('stops the match at once, and holds it until he resumes (%s)', async (how) => {
    const { room, host, friend } = await lobby({ maxPlayers: 3 });
    const page = await open(room, 'friend');
    const third = await open(room, 'third');
    await start(room, host, page, third);
    page[how]();
    page.send('net.ready', { ready: false });
    await waitFor(() => !friend().ready, 'his next message heard');
    expect(room.state.matchPausedBy).toBe('friend');
    for (const other of [host, third]) other.resume();
    await sleep(1_200);
    expect(room.state.matchResumeAt).toBe(0);
    page.show();
    page.resume();
    await goesOn(room);
  });

  it('is not told to stop again once the countdown runs', async () => {
    const { room, host } = await lobby();
    const page = await open(room, 'friend');
    await start(room, host, page);
    host.menu();
    await paused(room, 'owner');
    host.resume();
    await waitFor(() => room.state.matchResumeAt > 0, 'countdown', 3_000);
    const late = await open(room, 'friend');
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on', 4_500);
    expect(late.stops).toHaveLength(0);
  });
});

/* He clicks into another window: his page still draws and stays connected, so nothing else ends the pause (#3929). */
describe('a player who stays away with a live connection', () => {
  const limit = { timings: { seatReconnectSec: 1 } };
  async function awayMatch() {
    const { room, host, friend } = await lobby(limit);
    const away = await open(room, 'friend');
    const third = await open(room, 'third');
    await start(room, host, away, third);
    away.send('match.pause.request', { away: true });
    await paused(room, 'friend');
    return { room, host, away, third, friend };
  }

  it('holds the match until the limit, and then one Resume of anybody goes on without him', async () => {
    const { room, host, third, friend } = await awayMatch();
    third.resume();
    await sleep(300);
    expect(room.state.matchResumeAt).toBe(0);
    expect(friend().forfeited).toBe(false);
    await sleep(1_000);
    third.resume();
    await goesOn(room);
    expect(friend().forfeited).toBe(true);
    await waitFor(() => room.state.matchPausedBy === '', 'the others play on', 4_000);
    expect([...room.state.seats].filter((seat) => seat.connected && !seat.forfeited)).toHaveLength(2);
    expect(host.connection.isOpen).toBe(true);
  });

  it('waits as long as nobody presses Resume, and he comes back into his own seat', async () => {
    const { room, away, friend } = await awayMatch();
    await sleep(2_500);
    expect(friend()).toMatchObject({ connected: true, forfeited: false });
    away.resume();
    await goesOn(room);
    expect(friend()).toMatchObject({ connected: true, forfeited: false });
  });

  it('gives nobody up while another player has only just left', async () => {
    const { room, host, third, friend } = await awayMatch();
    await sleep(1_200);
    third.send('match.pause.request', { away: true });
    await sleep(100);
    host.resume();
    await sleep(300);
    expect(friend().forfeited).toBe(false);
    expect(room.state.matchResumeAt).toBe(0);
  });
});
