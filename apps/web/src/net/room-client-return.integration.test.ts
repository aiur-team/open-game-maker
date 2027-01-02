// @vitest-environment node

import { ColyseusTestServer } from '@colyseus/testing';
import { signGrant } from '@ogm/room-protocol';
import { createRoomsServer } from '@ogm/rooms';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RoomClient, type ClientTransport } from './room-client';
import { createRoomStore } from './room-store';

/* A page that comes back to its room after longer than the rejoin window, with the real room server (#3857). */
const grantSecret = 'rooms-return-grant-secret-32-bytes-long';
const pin = { gameId: 'game-return', branchId: 'main', buildId: 'build-1' };
let server: ColyseusTestServer;
let stop: () => Promise<unknown>;

beforeEach(async () => {
  const bundle = createRoomsServer({
    port: 0,
    grantSecret,
    internalSecret: 'rooms-return-internal-secret-32-bytes',
    apiInternalUrl: 'http://127.0.0.1:1',
    gamesOrigin: 'https://games.example.test',
    version: 'test',
    timings: {
      ownerReconnectSec: 0.2,
      playerReconnectSec: 0.2,
      seatReconnectSec: 0.2,
      seatSilentSec: 30,
      seatLateSec: 30,
      idleDisposeSec: 30,
      lobbyIdleSec: 30,
      callbackTimeoutMs: 50,
      callbackRetryMs: [1],
    },
    endedFetch: async () => new Response(null, { status: 204 }),
  });
  await bundle.gameServer.listen(0, '127.0.0.1');
  const address = bundle.gameServer.transport.server?.address();
  if (!address || typeof address === 'string') throw new Error('room server did not bind');
  Object.assign(bundle.gameServer, { port: address.port });
  server = new ColyseusTestServer(bundle.gameServer);
  stop = () => server.shutdown();
});
afterEach(() => stop());

const newRoom = (overrides: object = {}) =>
  server.createRoom('game', {
    ...pin,
    ownerId: 'host',
    maxPlayers: 2,
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    ...overrides,
  });
type Room = Awaited<ReturnType<typeof newRoom>>;

/** A page in the room, whose network can be cut. */
async function openPage(room: Room, userId: string) {
  let online = true;
  const network = async <T>(request: () => Promise<T>): Promise<T> => {
    if (!online) throw new TypeError('Load failed');
    return request();
  };
  const grant = async () => ({
    grant: await signGrant(
      {
        sub: userId,
        roomId: room.roomId,
        gameId: pin.gameId,
        role: userId === 'host' ? 'owner' : 'player',
        name: userId,
      },
      grantSecret,
      Date.now(),
    ),
    pin,
    expiresAt: Date.now() + 600_000,
  });
  const reconnect = vi.fn<ClientTransport['reconnect']>(() => Promise.reject(new Error('not honoured')));
  const store = createRoomStore();
  const statuses: string[] = [];
  store.subscribe(({ status }) => statuses.at(-1) !== status && statuses.push(status));
  const client = new RoomClient({
    roomsUrl: 'ws://unused.test',
    store,
    fetchGrant: () => network(grant),
    clientFactory: () => ({
      joinById: (roomId, options) => network(() => server.sdk.joinById(roomId, options) as never),
      reconnect,
    }),
  });
  await client.join({ roomId: room.roomId, ...(await grant()) });
  await vi.waitFor(() => expect(store.getState().status).toBe('connected'));
  return {
    client,
    store,
    statuses,
    reconnect,
    cut: () => {
      online = false;
      return client.leave(false, true);
    },
    restore: () => {
      online = true;
    },
  };
}
const seated = (room: Room) => [...room.state.seats].map(({ userId }) => userId);

it('gives the host his own seat again in the same page, and his friend sees him leave and come back', async () => {
  const room = await newRoom();
  const host = await openPage(room, 'host');
  const friend = await openPage(room, 'friend');
  host.statuses.length = 0;

  await host.cut();
  await vi.waitFor(() => expect(seated(room)).toEqual(['', 'friend']), 5_000);
  expect(host.store.getState().status).toBe('reconnecting');
  const seats = () => friend.store.getState().matchLobby!.seats;
  await vi.waitFor(() => expect(seats()[0]).toMatchObject({ userId: '', forfeited: false }));

  host.restore();
  await vi.waitFor(() => expect(host.store.getState().status).toBe('connected'), 10_000);
  expect(host.statuses).toEqual(['reconnecting', 'connected']);
  expect(host.store.getState()).toMatchObject({
    role: 'host',
    ownerId: 'host',
    you: { userId: 'host', playerIndex: 0 },
  });
  expect(host.reconnect).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(seats().map(({ userId }) => userId)).toEqual(['host', 'friend']));
}, 20_000);

it('knows from its welcome whether the match it left still runs', async () => {
  const room = await newRoom();
  const host = await openPage(room, 'host');
  const friend = await openPage(room, 'friend');
  const back = async () => {
    friend.restore();
    await vi.waitFor(() => expect(friend.store.getState().status).toBe('connected'), 10_000);
    return friend.store.getState().epochAtWelcome;
  };
  expect(friend.store.getState().epochAtWelcome).toBe('');

  host.client.send({ t: 'net.start.request', force: true });
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(room.state.startAt || Infinity), 5_000);
  await friend.cut();
  expect(await back()).toBe(room.state.epoch);

  const leftAt = Date.now();
  await friend.cut();
  // The host goes on without him, which he may after ten seconds. His page can still show the first absence, and a vote
  // about that one does not count: `opensAt` tells the two apart.
  await vi.waitFor(() => {
    const away = host.store.getState().matchAway;
    expect(away?.voters).toHaveLength(1);
    expect(away?.opensAt).toBeGreaterThanOrEqual(leftAt + 10_000);
  }, 5_000);
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + 11_000);
  host.client.send({ t: 'match.away.vote', epoch: room.state.epoch, yes: true });
  await vi.waitFor(() => expect(room.state.seats[1].forfeited).toBe(true), 5_000);
  vi.mocked(Date.now).mockRestore();
  host.client.send({ t: 'net.end.request', epoch: room.state.epoch });
  await vi.waitFor(() => expect(room.state.epoch).toBe(''));
  expect(await back()).toBe('');
}, 20_000);

it('is back in a running match before its time is up, and the others play on', async () => {
  // A phone that slept has only a part of its time left when it wakes up. Four seconds are less than the five tries
  // with the old connection took, which a match room never takes back.
  const room = await newRoom({ maxPlayers: 4, startLeadMs: 500, timings: { seatReconnectSec: 4 } });
  const host = await openPage(room, 'host');
  const sleeper = await openPage(room, 'sleeper');
  const others = [host, await openPage(room, 'third'), await openPage(room, 'fourth')];
  host.client.send({ t: 'net.start.request', force: true });
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(room.state.startAt || Infinity), 5_000);
  const { epoch } = room.state;
  const heard = others.map(({ client }) => {
    const pauses: string[] = [];
    client.subscribeNet(({ t }) => /^net\.(pause|resume|epoch\.end)$/u.test(t) && pauses.push(t));
    return pauses;
  });

  const send = vi.spyOn(host.client, 'send');
  sleeper.store.setState({ matchAway: { epoch, away: [], voters: [], opensAt: 1 } });
  await sleeper.cut();
  const missing = () => others.map(({ store }) => store.getState().matchAway?.away[0]?.userId);
  await vi.waitFor(() => expect(missing()).toEqual(others.map(() => 'sleeper')));
  sleeper.restore();
  await vi.waitFor(() => expect(heard).toEqual(others.map(() => ['net.pause', 'net.resume'])), 9_000);
  expect(missing()).toEqual(others.map(() => undefined));
  // Each page says once that it knows the vote, however much news of it there is.
  const votes = send.mock.calls.filter(([message]) => message.t === 'match.away.vote');
  expect(votes).toEqual([[{ t: 'match.away.vote', epoch, yes: false }]]);
  // The others hear of the resume a moment before his own page is welcomed.
  const inHisSeat = { status: 'connected', epochAtWelcome: epoch, you: { playerIndex: 1 } };
  await vi.waitFor(() => expect(sleeper.store.getState()).toMatchObject(inHisSeat));
  // What the old connection said last about a vote is over.
  expect(sleeper.store.getState().matchAway).toBeUndefined();
  expect(room.state.seats[1]).toMatchObject({ userId: 'sleeper', connected: true, forfeited: false });
  expect(room.state).toMatchObject({ epoch, pausedAt: 0 });
}, 20_000);

it('says that the room ended when it did so while the player was away', async () => {
  const room = await newRoom();
  const host = await openPage(room, 'host');
  await host.cut();
  await room.disconnect();
  host.restore();
  await vi.waitFor(() => expect(host.store.getState()).toMatchObject({ status: 'rejected' }), 10_000);
  expect(host.store.getState().rejection).toEqual({ code: 'ROOM_ENDED' });
}, 20_000);

it('shows the host a friend who joined while his own join was still on its way', async () => {
  const room = await newRoom();
  const join = room.onJoin.bind(room) as (...args: unknown[]) => unknown;
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  // The room prepares the host's welcome, and only then does the join reach his page.
  room.onJoin = async (...args: unknown[]) => {
    await join(...args);
    if (seated(room).filter(Boolean).length === 1) await arrived;
  };
  const opening = openPage(room, 'host');
  await vi.waitFor(() => expect(seated(room)).toContain('host'));
  await openPage(room, 'friend');
  arrive();
  const host = await opening;
  await vi.waitFor(() => expect(host.client.received().map(({ t }) => t)).toContain('welcome'));

  expect(host.store.getState().matchLobby!.seats.map(({ userId }) => userId)).toEqual(['host', 'friend']);
});
