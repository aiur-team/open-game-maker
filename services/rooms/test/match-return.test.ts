import { LIMITS_V2 } from '@ogm/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, newRoom, rejectionCode, sleep, startHarness, waitFor } from './helpers.js';

/* A player who is missing from a running match: how long it waits for him, and his way back into it (#3857). */
type Client = Awaited<ReturnType<typeof connect>>;
const { seatReconnectSec } = LIMITS_V2;
let harness: Harness;
/** How far the room's clock is put forward. */
let aheadMs = 0;

beforeAll(async () => {
  harness = await startHarness();
});
beforeEach(() => {
  aheadMs = 0;
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + aheadMs);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await harness.testServer.cleanup();
});
afterAll(async () => {
  await harness.testServer.shutdown();
});

const newLobby = (overrides: Partial<GameRoomOptions> = {}) =>
  newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 500,
    timings: { seatReconnectSec },
    ...overrides,
  });
const enter = (room: GameRoom, userId: string) =>
  connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
const seatOf = (room: GameRoom, userId: string) => [...room.state.seats].find((seat) => seat.userId === userId);

/** Asked for its tick, the page answers, as the SDK in it does. A page that nobody looks at still can. */
function answers(...pages: Client[]) {
  for (const page of pages)
    page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) =>
      page.send('net.pause.position', { epoch, tick: 60 }),
    );
}

/** Heard only after the clock has jumped, he would be late himself, and with nobody left the match would end. */
async function hasStopped(room: GameRoom, host: Client, stop: unknown) {
  host.send('net.pause.ack', stop);
  await waitFor(() => room['matchPauseAcks'].has(host.sessionId), 'the room heard that the host has stopped');
}

async function startMatch(room: GameRoom, host: Client) {
  host.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'match started');
  await sleep(550);
  return room.state.epoch;
}

async function newMatch(overrides: Partial<GameRoomOptions> = {}) {
  const room = await newLobby(overrides);
  const host = await enter(room, 'owner');
  const guest = await enter(room, 'guest');
  const epoch = await startMatch(room, host);
  for (const page of [host, guest]) page.send('net.pause.position', { epoch, tick: 0 });
  return { room, host, guest, epoch };
}

/** The connection breaks, as when an iPhone puts the page to sleep. */
async function drops(room: GameRoom, client: Client, userId = 'guest') {
  await client.leave(false);
  await waitFor(() => seatOf(room, userId)?.connected === false, `${userId} missing`);
}

async function passes(seconds: number) {
  aheadMs += seconds * 1_000;
  await sleep(60);
}

/** The host and guests in a running match. Every page answers for its game, so a pause finds its common stop. */
async function matchOf(...names: string[]) {
  const room = await newLobby();
  const pages = new Map<string, Client>();
  for (const name of ['owner', ...names]) pages.set(name, await enter(room, name));
  const epoch = await startMatch(room, pages.get('owner')!);
  for (const page of pages.values()) {
    page.send('net.pause.position', { epoch, tick: 0 });
    page.onMessage('net.pause.prepare', (stop: unknown) => page.send('net.pause.ack', stop));
  }
  answers(...pages.values());
  return { room, epoch, page: (name: string) => pages.get(name)! };
}

/** A phone that is put away: its page says so and stays connected. */
async function putsAway(room: GameRoom, page: Client, userId: string) {
  page.send('match.pause.request', { away: true });
  await waitFor(() => room['matchAwayHolds'].has(userId) && room.state.pausedAt !== 0, `the match waits for ${userId}`);
}

const givenUp = (room: GameRoom, userId = 'guest') => seatOf(room, userId)?.forfeited;
const goesOn = (room: GameRoom) =>
  waitFor(() => room.state.pausedAt === 0 && room.state.matchPausedBy === '', 'the match goes on', 6_000);

describe('a missing player while several others are there', () => {
  it.each([
    ['breaks the connection', async (room: GameRoom, page: Client) => drops(room, page)],
    ['puts the phone away', async (room: GameRoom, page: Client) => putsAway(room, page, 'guest')],
  ])('who %s is given up after 15 seconds, and the match goes on by itself', async (_, goes) => {
    const { room, epoch, page } = await matchOf('guest', 'third');
    await goes(room, page('guest'));
    await passes(13);
    await sleep(1_100);
    expect(givenUp(room)).toBe(false);
    await passes(2);
    await waitFor(() => givenUp(room) === true, 'the seat is given up');
    await goesOn(room);
    expect(room.state.epoch).toBe(epoch);
    expect(['owner', 'third'].map((name) => givenUp(room, name))).toEqual([false, false]);
  });

  it('is given up after the same 15 seconds when his sleeping phone loses the connection too', async () => {
    const { room, page } = await matchOf('guest', 'third');
    await putsAway(room, page('guest'), 'guest');
    await passes(10);
    await drops(room, page('guest'));
    await passes(6);
    await waitFor(() => givenUp(room) === true, 'the seat is given up');
    await goesOn(room);
  });

  it('keeps his seat when he presses Resume in time', async () => {
    const { room, page } = await matchOf('guest', 'third');
    await putsAway(room, page('guest'), 'guest');
    await passes(12);
    page('guest').send('match.resume.request', {});
    await goesOn(room);
    await passes(20);
    await sleep(1_100);
    expect(givenUp(room)).toBe(false);
  });

  it('leaves a pause alone that somebody who is there asked for', async () => {
    const { room, page } = await matchOf('guest', 'third');
    page('owner').send('match.pause.request', {});
    await waitFor(() => room.state.pausedAt !== 0, 'paused');
    page('guest').send('match.pause.request', { away: true });
    await waitFor(() => room['matchAwayHolds'].has('guest'), 'away');
    await passes(16);
    await waitFor(() => givenUp(room) === true, 'the seat is given up');
    await sleep(300);
    expect(room.state).toMatchObject({ matchPausedBy: 'owner', matchResumeAt: 0 });
  });

  it('does not count for two players: the one who stays waits, and decides', async () => {
    const { room, page } = await matchOf('guest');
    await putsAway(room, page('guest'), 'guest');
    await passes(40);
    await sleep(1_100);
    expect(givenUp(room)).toBe(false);
    expect(room.state.matchPausedBy).toBe('guest');
  });

  it('does not count for three when two are away: one alone has nobody to play with', async () => {
    const { room, page } = await matchOf('guest', 'third');
    await putsAway(room, page('guest'), 'guest');
    page('third').send('match.pause.request', { away: true });
    await waitFor(() => room['matchAwayHolds'].size === 2, 'both away');
    await passes(20);
    await sleep(1_100);
    expect(['guest', 'third'].map((name) => givenUp(room, name))).toEqual([false, false]);
  });
});

describe('a player whose connection breaks', () => {
  it('has a minute to come back, twice as long as in a lobby', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    await drops(room, await enter(room, 'guest'));
    await passes(29);
    expect(seatOf(room, 'guest')).toBeDefined();
    await passes(2);
    expect(seatOf(room, 'guest')).toBeUndefined();

    const guest = await enter(room, 'guest');
    await startMatch(room, host);
    await drops(room, guest);
    await passes(59);
    expect(seatOf(room, 'guest')).toMatchObject({ forfeited: false });
    await passes(2);
    expect(seatOf(room, 'guest')).toMatchObject({ forfeited: true });
  });

  it('comes back when he had left the page before, so that his game never reached the common stop', async () => {
    const { room, host, guest, epoch } = await newMatch();
    answers(host, guest);
    const stop = host.waitForMessage('net.pause.prepare');
    guest.send('match.pause.request', { away: true });
    const target = await stop;
    host.send('net.pause.ack', target);
    await drops(room, guest);
    await passes(50);

    const back = await enter(room, 'guest');
    back.send('net.pause.ack', target);
    back.send('match.resume.request', {});
    await waitFor(() => room.state.matchResumeAt > 0, 'countdown');
    expect(seatOf(room, 'guest')).toMatchObject({ seat: 1, connected: true, forfeited: false });
    expect(room.state.epoch).toBe(epoch);
  });

  it.each(['before the common stop', 'after it'])(
    'is not held up by his dead old connection, which the room drops %s',
    async (when) => {
      const { room, host, guest: old } = await newMatch();
      // From Wi-Fi to mobile data: the new page is there before the room knows that the old connection is dead.
      const page = await enter(room, 'guest');
      answers(host, page, ...(when === 'after it' ? [old] : []));
      const stop = host.waitForMessage('net.pause.prepare', 4_000);
      host.send('match.pause.request', {});
      host.send('match.resume.request', {});
      if (when === 'before the common stop') {
        await sleep(150);
        await old.leave(false);
      }
      const target = await stop;
      for (const client of [host, page]) client.send('net.pause.ack', target);
      if (when === 'after it') {
        await sleep(150);
        expect(room.state.matchResumeAt).toBe(0);
        await old.leave(false);
      }
      await waitFor(() => room.state.matchResumeAt > 0, 'countdown without a second Resume');
    },
  );

  it('leaves the seat to his new page, however late the old one ends or comes back', async () => {
    const { room, guest: old, epoch } = await newMatch({ timings: { seatReconnectSec: 0.2 } });
    const page = await enter(room, 'guest');
    const over = vi.fn();
    page.onLeave(over);
    await old.leave(false);
    const again = await enter(room, 'guest');
    await again.leave(false);
    await sleep(300);
    expect(over).not.toHaveBeenCalled();
    expect(seatOf(room, 'guest')).toMatchObject({ seat: 1, connected: true, forfeited: false });
    expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
  });
});

describe('a match that loses a player for good', () => {
  it('leaves the others where they stand when he has closed the page and is given up', async () => {
    const { room, host, guest } = await newMatch();
    answers(host);
    const stop = host.waitForMessage('net.pause.prepare', 4_000);
    // His page asks for a pause and is gone before the room can hear where its game stands.
    guest.send('match.pause.request', { away: true });
    await drops(room, guest);
    await passes(61);
    // The others stand at tick 60. With a stop a minute ahead their games would run on that long behind the pause card.
    const target = await stop;
    expect(target.tick).toBeLessThan(120);
    host.send('net.pause.ack', target);
    await waitFor(() => room.state.matchResumeAt > 0, 'countdown');
    expect(seatOf(room, 'guest')).toMatchObject({ forfeited: true });
  });

  it('can be ended by the friend who was away when the host left, and lets the host in again', async () => {
    const { room, host, guest, epoch } = await newMatch();
    await drops(room, guest);
    await host.leave();
    await waitFor(() => seatOf(room, 'owner')?.forfeited === true, 'host gone');
    expect(await rejectionCode(enter(room, 'owner'))).toBe('ROOM_FULL');

    const back = await enter(room, 'guest');
    expect(room.state).toMatchObject({ epoch, primarySeat: 1 });
    back.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match over');
    await enter(room, 'owner');
    expect(seatOf(room, 'owner')).toMatchObject({ connected: true, forfeited: false });
  });
});

describe('a page that nobody looks at, but that stays connected', () => {
  it('has as long as a missing player, and then the others play on at once', async () => {
    const { room, host, guest } = await newMatch();
    answers(host, guest);
    const stop = host.waitForMessage('net.pause.prepare');
    guest.send('match.pause.request', { away: true });
    await hasStopped(room, host, await stop);
    await passes(31);
    expect(seatOf(room, 'guest')).toMatchObject({ connected: true, forfeited: false });
    await passes(31);
    await waitFor(() => seatOf(room, 'guest')?.connected === false, 'sent away', 3_000);
    expect(seatOf(room, 'guest')).toMatchObject({ forfeited: true });
    await waitFor(() => room.state.matchResumeAt > 0, 'countdown for the others');
    expect(await rejectionCode(enter(room, 'guest'))).toBe('ROOM_FULL');
  });

  it('gets no more time when it loses its connection meanwhile and comes back unseen', async () => {
    const { room, host, guest } = await newMatch();
    answers(host, guest);
    const stop = host.waitForMessage('net.pause.prepare');
    guest.send('match.pause.request', { away: true });
    await hasStopped(room, host, await stop);
    await passes(40);
    await drops(room, guest);
    const unseen = await enter(room, 'guest');
    unseen.send('match.pause.request', { away: true });
    await sleep(60);
    await passes(31);
    await waitFor(() => seatOf(room, 'guest')?.connected === false, 'sent away', 3_000);
  });

  it('has all of that time from the start of the match on, however long he was away in the lobby before', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    answers(host, guest);
    guest.send('match.pause.request', { away: true });
    // The room has to hear it before the two minutes, or they would not count for it.
    await sleep(60);
    await passes(120);
    const stop = host.waitForMessage('net.pause.prepare', 4_000);
    await startMatch(room, host);
    await hasStopped(room, host, await stop);
    expect(room.state.matchPausedBy).toBe('guest');
    await passes(31);
    expect(seatOf(room, 'guest')).toMatchObject({ connected: true, forfeited: false });
    await passes(31);
    await waitFor(() => seatOf(room, 'guest')?.connected === false, 'sent away', 3_000);
  });

  it('keeps its seat when the player resumes just before the room looks who has not stopped yet', async () => {
    const { room, host, guest } = await newMatch();
    answers(host, guest);
    const stop = host.waitForMessage('net.pause.prepare');
    guest.send('match.pause.request', { away: true });
    const target = await stop;
    host.send('net.pause.ack', target);
    await passes(29);
    guest.send('match.resume.request', {});
    await sleep(60);
    await passes(2);
    guest.send('net.pause.ack', target);
    await waitFor(() => room.state.matchResumeAt > 0, 'countdown');
    expect(seatOf(room, 'guest')).toMatchObject({ connected: true, forfeited: false });
  });
});

it('does not stop the match again when a forfeited player closes his page', async () => {
  const { room, host, epoch } = await newMatch({ timings: { seatReconnectSec: 0.5, seatSilentSec: 0.5 } });
  const plays = setInterval(() => host.send('net.checksum', { epoch, scope: 'shared', tick: 1, sum: 1 }), 100);
  onTestFinished(() => clearInterval(plays));
  // The guest's game has crashed, but his page stays and joins again (#3379).
  await waitFor(() => seatOf(room, 'guest')?.connected === false, 'silent page sent away', 4_000);
  const page = await enter(room, 'guest');
  await waitFor(() => seatOf(room, 'guest')?.forfeited === true, 'forfeited', 2_000);
  await waitFor(() => room.state.pausedAt === 0, 'the others play on');
  await drops(room, page);
  await sleep(700);
  expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
});
