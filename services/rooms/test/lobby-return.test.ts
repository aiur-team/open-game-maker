import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, joinOptions, newRoom, rejectionCode, sleep, startHarness, waitFor } from './helpers.js';

/* Away for longer than the rejoin window while no match runs: the seat is emptied, never forfeited (#3857). */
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

const newLobby = (overrides: Partial<GameRoomOptions> = {}) =>
  newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 500,
    ...overrides,
  });
const enter = (room: GameRoom, userId: string) =>
  connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
const refusal = async (room: GameRoom, userId: string) =>
  rejectionCode(enter(room, userId).then((client) => client.leave()));
const seats = (room: GameRoom) => [...room.state.seats].map(({ userId }) => userId);
const seatOf = (room: GameRoom, userId: string) => [...room.state.seats].find((seat) => seat.userId === userId);
const gone = (room: GameRoom, userId: string) =>
  waitFor(() => !seats(room).includes(userId), `${userId}'s seat emptied`, 2_000);

/** The connection breaks, as when an iPhone puts the page to sleep, and nobody comes back within the window. */
async function goAway(room: GameRoom, client: { leave(consented?: boolean): Promise<unknown> }, userId: string) {
  await client.leave(false);
  await gone(room, userId);
}

async function startMatch(room: GameRoom, client: { send(type: string, payload?: unknown): void }) {
  client.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'match started');
  await sleep(550);
  return room.state.epoch;
}

describe('away before a match', () => {
  it('gives the guest and the host their own seats back, with their names and the host’s rights', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await goAway(room, guest, 'guest');
    expect(room.state.seats[1]).toMatchObject({ userId: '', name: '', forfeited: false, connected: false });
    await enter(room, 'guest');
    expect(seatOf(room, 'guest')).toMatchObject({ seat: 1, name: 'guest', connected: true, ready: false });

    await goAway(room, host, 'owner');
    const back = await enter(room, 'owner');
    expect(seatOf(room, 'owner')).toMatchObject({ seat: 0, name: 'owner', connected: true });
    expect(room.state.members.get('owner')).toMatchObject({ role: 'owner', playerIndex: 0 });
    expect(room.state.editorSessionId).toBe(back.sessionId);
    await startMatch(room, back);
    expect(room.state.primarySeat).toBe(0);
  });

  it('does not hold up the others, also when the absent player had left the page before', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    host.send('net.ready', { ready: true });
    host.send('match.pause.request', { away: true });
    await goAway(room, host, 'owner');

    guest.send('net.ready', { ready: true });
    guest.send('net.start.request');
    await waitFor(() => room.state.epoch !== '', 'match started without the host');
    expect(seats(room)).toEqual(['', 'guest', '', '']);
    await waitFor(() => Date.now() > room.state.startAt + 50, 'match under way', 4_000);
    expect(room.state).toMatchObject({ matchPausedBy: '', pausedAt: 0 });
  });

  it('shares one seat between two pages of the same account', async () => {
    const room = await newLobby();
    await enter(room, 'owner');
    const old = await enter(room, 'guest');
    await goAway(room, old, 'guest');
    const link = await enter(room, 'guest');
    const tab = await enter(room, 'guest');
    expect(seats(room)).toEqual(['owner', 'guest', '', '']);

    await link.leave(false);
    await sleep(350);
    expect(seatOf(room, 'guest')).toMatchObject({ seat: 1, connected: true });
    await tab.leave(false);
    await gone(room, 'guest');
  });

  it('stays open for its players when everybody is away, then closes', async () => {
    const room = await newLobby({ timings: { seatReconnectSec: 0.1, idleDisposeSec: 0.2, lobbyIdleSec: 1.2 } });
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await Promise.all([goAway(room, host, 'owner'), goAway(room, guest, 'guest')]);
    await sleep(500);
    const back = await enter(room, 'guest');
    expect(seatOf(room, 'guest')?.seat).toBe(1);

    await goAway(room, back, 'guest');
    await waitFor(() => room.state.phase === 'ended', 'closed after the limit', 2_500);
  });

  it('stays open just as long when the last player drops while his match is about to start', async () => {
    const room = await newLobby({ timings: { seatReconnectSec: 0.1, idleDisposeSec: 0.2, lobbyIdleSec: 30 } });
    const host = await enter(room, 'owner');
    host.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'match about to start');
    await goAway(room, host, 'owner');
    expect(room.state.epoch).toBe('');
    await sleep(400);
    await enter(room, 'owner');
    expect(seatOf(room, 'owner')).toMatchObject({ seat: 0, connected: true });
  });
});

describe('whose seat an empty one is', () => {
  it('gives a newcomer another seat first, and then says that the room is full', async () => {
    const room = await newLobby({ maxPlayers: 3 });
    await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await goAway(room, guest, 'guest');
    await enter(room, 'second');
    expect(seats(room)).toEqual(['owner', '', 'second']);
    await enter(room, 'third');
    expect(seats(room)).toEqual(['owner', 'third', 'second']);
    expect(seatOf(room, 'third')?.name).toBe('third');
    expect(await refusal(room, 'guest')).toBe('ROOM_FULL');
  });

  it('never gives away the host’s seat, to a newcomer or to a player who wants to move', async () => {
    const room = await newLobby({ maxPlayers: 2 });
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await goAway(room, host, 'owner');
    expect(await refusal(room, 'stranger')).toBe('ROOM_FULL');
    guest.send('net.seat.request', { seat: 0 });
    await waitFor(() => room.droppedCounts['net.seat.request'] === 1, 'move refused');
    const claim = { ...(await joinOptions(room, 'stranger', 'player')), seat: 0 };
    expect(await rejectionCode(harness.testServer.connectTo(room, claim))).toBe('SEAT_TAKEN');
    expect(await rejectionCode(connect(harness.testServer, room, 'stranger', 'owner'))).toBe('GRANT_INVALID');
    await enter(room, 'owner');
    expect(seats(room)).toEqual(['owner', 'guest']);
  });

  it('lets a player who left on purpose come back, but keeps nothing for him', async () => {
    const room = await newLobby({ maxPlayers: 2 });
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await guest.leave();
    await gone(room, 'guest');
    await enter(room, 'guest');
    expect(seats(room)).toEqual(['owner', 'guest']);

    await host.leave();
    await gone(room, 'owner');
    expect(room.optionsForReuse()).not.toHaveProperty('ownerCanRejoin');
    await enter(room, 'second');
    expect(seats(room)).toEqual(['second', 'guest']);
    expect(await refusal(room, 'owner')).toBe('ROOM_FULL');
    expect(room.optionsForReuse()).toHaveProperty('ownerCanRejoin', false);
  });

  it('lets him come back too when he leaves during the countdown and the start is called off', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const leaves = await enter(room, 'leaves');
    const drops = await enter(room, 'drops');
    await enter(room, 'kicked');
    host.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'countdown');
    host.send('kick', { userId: 'kicked' });
    await leaves.leave();
    await waitFor(() => [1, 3].every((seat) => room.state.seats[seat]!.forfeited), 'both gone');
    await drops.leave(false);
    await waitFor(() => room.state.epoch === '', 'the start is called off');
    await enter(room, 'leaves');
    expect(seatOf(room, 'leaves')).toMatchObject({ seat: 1, connected: true, forfeited: false });
    expect(await refusal(room, 'kicked')).toBe('SEAT_TAKEN');
  });

  it('keeps out whoever was sent out', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    await enter(room, 'guest');
    host.send('kick', { userId: 'guest' });
    await waitFor(() => room.state.seats[1]?.forfeited === true, 'guest sent out');
    expect(await refusal(room, 'guest')).toBe('SEAT_TAKEN');

    const other = await enter(room, 'other');
    await goAway(room, other, 'other');
    room.revoke({ userId: 'other' });
    expect(await refusal(room, 'other')).toBe('GRANT_REVOKED');
  });
});

describe('when nobody is left', () => {
  it('ends with the last player who leaves, unless somebody may still come back', async () => {
    const empty = await newLobby();
    const alone = await enter(empty, 'owner');
    await alone.leave();
    await waitFor(() => empty.state.phase === 'ended', 'ended with its last player');

    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await goAway(room, host, 'owner');
    await guest.leave();
    await gone(room, 'guest');
    await sleep(100);
    expect(room.state.phase).toBe('playing');
    await enter(room, 'owner');
    expect(seats(room)).toEqual(['owner', '', '', '']);
  });
});

describe('a match in between', () => {
  it('forfeits during the match as before, and opens the lobby to the same player after it', async () => {
    const room = await newLobby({ maxPlayers: 2 });
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    const epoch = await startMatch(room, host);
    await guest.leave(false);
    await waitFor(() => room.state.seats[1]?.forfeited === true, 'guest forfeited', 2_000);
    expect(room.state.seats[1]?.userId).toBe('guest');
    expect(await refusal(room, 'guest')).toBe('ROOM_FULL');

    host.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match over');
    await goAway(room, host, 'owner');
    // The host's seat is his after the match too, whoever comes first.
    await enter(room, 'guest');
    expect(await refusal(room, 'stranger')).toBe('ROOM_FULL');
    await enter(room, 'owner');
    expect(seats(room)).toEqual(['owner', 'guest']);
  });

  it('ends a match that everybody has left, and opens the lobby to them', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await startMatch(room, host);
    await Promise.all([host.leave(false), guest.leave(false)]);
    await waitFor(() => room.state.epoch === '', 'match over', 2_000);
    const back = await enter(room, 'guest');
    await enter(room, 'owner');
    expect(seats(room)).toEqual(['owner', 'guest', '', '']);
    expect(room.state.members.get('owner')).toMatchObject({ role: 'owner', connected: true });
    back.send('net.ready', { ready: true });
    await waitFor(() => seatOf(room, 'guest')?.ready === true, 'in the lobby');
  });

  it('keeps a match closed to players it started without, and their seats to newcomers', async () => {
    const room = await newLobby({ maxPlayers: 3 });
    const host = await enter(room, 'owner');
    await enter(room, 'guest');
    const away = await enter(room, 'away');
    await goAway(room, away, 'away');
    const epoch = await startMatch(room, host);
    expect(await refusal(room, 'away')).toBe('ROOM_FULL');
    expect(await refusal(room, 'stranger')).toBe('ROOM_FULL');
    expect(seats(room)).toEqual(['owner', 'guest', '']);

    host.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match over');
    await enter(room, 'away');
    expect(seats(room)).toEqual(['owner', 'guest', 'away']);
  });

  it('tells the API whether the host can still use this room', async () => {
    const room = await newLobby({ maxPlayers: 2 });
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    await goAway(room, host, 'owner');
    expect(room.optionsForReuse()).not.toHaveProperty('ownerCanRejoin');
    await startMatch(room, guest);
    expect(room.optionsForReuse()).toHaveProperty('ownerCanRejoin', false);
  });
});

describe('what a page that comes back is told', () => {
  it('sees the others arrive again, because their games forgot its choices with the emptied seat', async () => {
    const room = await newLobby();
    const host = await enter(room, 'owner');
    const guest = await enter(room, 'guest');
    const order: string[] = [];
    host.onMessage('net.seats', (message: { seats: { userId: string }[] }) =>
      order.push(message.seats.some((seat) => seat.userId === 'guest') ? 'back' : 'gone'),
    );
    await goAway(room, guest, 'guest');
    const tables: string[][] = [];
    await connect(harness.testServer, room, 'guest', 'player', (back) =>
      back.onMessage('*', (type, message: { seats?: { userId: string }[] }) => {
        // A page listens only from its welcome on.
        if (type === 'welcome') tables.length = 0;
        if (type === 'net.seats') tables.push(message.seats!.map(({ userId }) => userId).filter(Boolean));
      }),
    );
    await waitFor(() => tables.length === 2 && order.at(-1) === 'back', 'both tables');
    await sleep(100);
    expect(tables).toEqual([['guest'], ['owner', 'guest']]);
    expect(order.at(-1)).toBe('back');
  });
});
