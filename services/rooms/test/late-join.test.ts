import { MATCH_RUNNING_STATUS } from '@ogm/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, defaultTimings, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/*
 * Where every page waits for every player's input, a seat given away during a match stops all of them until its page has
 * loaded, and ends their match when that page closes. So the room turns late people away until the match is over (#3875).
 */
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

type Client = Awaited<ReturnType<typeof connect>>;

const enter = (room: GameRoom, userId: string) =>
  connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
const seats = (room: GameRoom) => [...room.state.seats].map(({ userId }) => userId);
const seatOf = (room: GameRoom, userId: string) => [...room.state.seats].find((seat) => seat.userId === userId);

/** What the room says to somebody it turns away, with the status of its answer. */
async function answer(room: GameRoom, userId: string): Promise<object | undefined> {
  try {
    await enter(room, userId);
    return undefined;
  } catch (error) {
    const { code, message } = error as Error & { code: number };
    return { status: code, ...(JSON.parse(message) as object) };
  }
}
/* An app from before this status reads "Room is full" and offers the way back to the games. */
const waits = (room: GameRoom) => ({ status: MATCH_RUNNING_STATUS, code: 'ROOM_FULL', max: room.state.maxPlayers });
const full = (room: GameRoom) => ({ status: 429, code: 'ROOM_FULL', max: room.state.maxPlayers });

async function start(room: GameRoom, client: Client): Promise<string> {
  client.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'match started');
  return room.state.epoch;
}

/** A match that has begun, with these players in it. */
async function running<const Players extends string[]>(players: Players, overrides: Partial<GameRoomOptions> = {}) {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 500,
    ...overrides,
  });
  const clients: Client[] = [];
  for (const userId of players) clients.push(await enter(room, userId));
  const epoch = await start(room, clients[0]!);
  await sleep(550);
  const end = async () => {
    clients[0]!.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match over');
  };
  return { room, clients: clients as { [Index in keyof Players]: Client }, epoch, end };
}

describe('somebody who opens the link during a match', () => {
  it('never reaches the players, and is in as soon as their match is over', async () => {
    const { room, clients, epoch, end } = await running(['owner', 'guest']);
    const heard: string[] = [];
    for (const client of clients) client.onMessage('*', (type) => heard.push(String(type)));

    for (let tries = 0; tries < 3; tries += 1) expect(await answer(room, 'friend')).toEqual(waits(room));
    await sleep(defaultTimings.seatReconnectSec * 1_000 + 100);
    expect(heard.filter((type) => type !== 'net.tick')).toEqual([]);
    expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
    expect(seats(room)).toEqual(['owner', 'guest', '', '']);

    await end();
    await enter(room, 'friend');
    expect(seats(room)).toEqual(['owner', 'guest', 'friend', '']);
  });

  it('waits during the countdown, which goes on', async () => {
    const { room, end } = await running(['owner', 'guest']);
    await end();
    const owner = await enter(room, 'owner');
    await start(room, owner);
    expect(await answer(room, 'friend')).toEqual(waits(room));
    await sleep(550);
    expect(room.state.epoch).not.toBe('');
  });

  it('is in when the host opens the editor, which ends the match for everybody', async () => {
    const { room, clients, epoch } = await running(['owner', 'guest']);
    const ends = clients.map((client) => client.waitForMessage('net.epoch.end'));
    clients[0].send('phase', { to: 'editing' });
    expect(await Promise.all(ends)).toEqual([expect.objectContaining({ epoch }), expect.objectContaining({ epoch })]);
    await waitFor(() => room.state.phase === 'editing', 'editor open');
    expect(room.state).toMatchObject({ epoch: '', pausedAt: 0 });
    await enter(room, 'friend');

    // Back from the editor, he can start the next match with all of them.
    clients[0].send('phase', { to: 'playing' });
    await waitFor(() => room.state.phase === 'playing', 'back in play');
    expect(await start(room, clients[0])).not.toBe(epoch);
    expect(seats(room)).toEqual(['owner', 'guest', 'friend', '']);
  });

  it('reads that the room is full where the players of the match leave no seat for the next one', async () => {
    const { room, clients, end } = await running(['owner', 'guest'], { maxPlayers: 2 });
    expect(await answer(room, 'friend')).toEqual(full(room));
    await clients[1].leave();
    await waitFor(() => seatOf(room, 'guest')?.forfeited === true, 'seat given up');
    expect(await answer(room, 'friend')).toEqual(waits(room));
    await end();
    await enter(room, 'friend');
    expect(seats(room)).toEqual(['owner', 'friend']);
  });

  it('may watch a full match where the room lets people watch, without a seat', async () => {
    const watched = await running(['owner', 'guest'], { maxPlayers: 2, spectators: 'on' });
    const friend = await enter(watched.room, 'friend');
    expect([...watched.room.state.spectators]).toEqual(['friend']);
    expect(seats(watched.room)).toEqual(['owner', 'guest']);

    // Back after a short break, he watches on, although a player has given his seat up in the meantime.
    await watched.clients[1].leave();
    await waitFor(() => seatOf(watched.room, 'guest')?.forfeited === true, 'seat given up');
    await friend.leave(false);
    await waitFor(() => watched.room.state.spectators.length === 0, 'friend away');
    await enter(watched.room, 'friend');
    expect([...watched.room.state.spectators]).toEqual(['friend']);
    expect(await answer(watched.room, 'guest')).toEqual(waits(watched.room));

    const open = await running(['owner', 'guest'], { spectators: 'on' });
    expect(await answer(open.room, 'friend')).toEqual(waits(open.room));
  });
});

describe('a player of the match', () => {
  it('comes back to his seat within the window', async () => {
    const { room, clients, epoch } = await running(['owner', 'guest'], {
      timings: { ...defaultTimings, seatReconnectSec: 2 },
    });
    await clients[1].leave(false);
    await waitFor(() => seatOf(room, 'guest')?.connected === false, 'guest away');
    await enter(room, 'guest');
    expect(seatOf(room, 'guest')).toMatchObject({ seat: 1, connected: true, forfeited: false });
    expect(room.state.epoch).toBe(epoch);
  });

  it.each([
    ['left for good', true],
    ['was away for too long', false],
  ])('who %s waits for the next match like a late friend', async (_case, onPurpose) => {
    const { room, clients, end } = await running(['owner', 'guest', 'third'], { maxPlayers: 3 });
    await clients[1].leave(onPurpose);
    await waitFor(() => seatOf(room, 'guest')?.forfeited === true, 'seat given up', 2_000);
    expect(await answer(room, 'guest')).toEqual(waits(room));
    await end();
    await enter(room, 'guest');
    expect(seats(room)).toEqual(['owner', 'guest', 'third']);
  });

  it('who was sent out does not come back by himself', async () => {
    const { room, clients } = await running(['owner', 'guest', 'third']);
    clients[0].send('kick', { userId: 'guest' });
    await waitFor(() => seatOf(room, 'guest')?.forfeited === true, 'guest sent out');
    expect(await answer(room, 'guest')).toEqual({ status: 409, code: 'SEAT_TAKEN', seat: 1 });
  });
});

it('still lets people in during play where one page runs the game for everybody', async () => {
  const { room, epoch } = await running(['owner', 'guest'], { mode: 'host' });
  await enter(room, 'friend');
  expect(seats(room)).toEqual(['owner', 'guest', 'friend', '']);
  expect(room.state.epoch).toBe(epoch);
});
