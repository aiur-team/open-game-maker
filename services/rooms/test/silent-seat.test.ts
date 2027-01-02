import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/*
 * A per-seat match waits for every seat's input, so a page that froze with its socket still open would hold the other
 * player for good (#3379). The room sends it away, and the ordinary rejoin window decides the match.
 */
const defaults = { idleDisposeSec: 30, seatReconnectSec: 2, seatSilentSec: 1 };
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

async function running(mode: 'per-seat' | 'host', timings: object = defaults) {
  const room = await newRoom(harness.testServer, { protocol: 2, maxPlayers: 2, startLeadMs: 500, timings, mode });
  const owner = await connect(harness.testServer, room, 'owner', 'owner');
  const guest = await connect(harness.testServer, room, 'guest', 'player');
  owner.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'epoch minted');
  const play = (client: typeof owner) => {
    const checksum = { epoch: room.state.epoch, scope: 'shared', tick: 1, sum: 1 };
    const timer = setInterval(() => client.send('net.checksum', checksum), 300);
    return () => clearInterval(timer);
  };
  const seat = (userId: string) => [...room.state.seats].find((row) => row.userId === userId)!;
  return { room, owner, guest, play, seat };
}

describe('a connected seat that stopped playing', () => {
  it('goes offline, then forfeits, while the seat that plays stays', async () => {
    const { owner, guest, play, seat } = await running('per-seat');
    const stopOwner = play(owner);
    const stopGuest = play(guest);
    // Past the time a page gets to load, so what counts from here is the silence after it played.
    await sleep(2_500);
    expect(seat('guest').connected).toBe(true);
    stopGuest();

    await waitFor(() => !seat('guest').connected, 'guest sent away', 6_000);
    expect(seat('guest').forfeited).toBe(false);
    await waitFor(() => seat('guest').forfeited, 'guest forfeited', 4_000);
    stopOwner();
    expect(seat('owner')).toMatchObject({ connected: true, forfeited: false });
  }, 15_000);

  it('keeps its seat when it comes back inside the window', async () => {
    const { room, owner, guest, play, seat } = await running('per-seat');
    const stopOwner = play(owner);
    play(guest)();
    await waitFor(() => !seat('guest').connected, 'guest sent away', 6_000);

    const back = await connect(harness.testServer, room, 'guest', 'player');
    const stopBack = play(back);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    stopOwner();
    stopBack();
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
  }, 15_000);

  it('is left alone while the match is paused, and in a host match', async () => {
    const paused = await running('per-seat');
    paused.owner.send('match.pause.request', {});
    await waitFor(() => paused.room.state.matchPausedBy !== '', 'match paused', 2_000);
    const host = await running('host');
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    for (const { seat } of [paused, host]) expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
  }, 15_000);
});

/*
 * A line that stands still keeps its socket open, and the match froze for ten seconds with nothing but a name at the top
 * edge (#3881). Now it stops in the same pause as for a lost connection.
 */
describe('a connected seat that is late', () => {
  const late = { idleDisposeSec: 30, seatReconnectSec: 20, seatSilentSec: 10, seatLateSec: 1 };

  async function match() {
    const game = await running('per-seat', late);
    const { room, owner, guest, play } = game;
    const silent = new Set<unknown>();
    for (const page of [owner, guest]) {
      const { epoch } = room.state;
      const say = (type: string, payload: object) => void (silent.has(page) || page.send(type, { epoch, ...payload }));
      say('net.pause.position', { tick: 0 });
      page.onMessage('net.pause.probe', () => say('net.pause.position', { tick: 90 }));
      page.onMessage('net.pause.prepare', ({ tick }: { tick: number }) => say('net.pause.ack', { tick }));
    }
    return { ...game, silent, stopOwner: play(owner), stopGuest: play(guest) };
  }

  it('stops the match in a pause that names it, and goes on with three beats once it is heard again', async () => {
    const { room, guest, play, seat, silent, stopOwner, stopGuest } = await match();
    await sleep(2_500);
    expect(room.state.matchPausedBy).toBe('');
    stopGuest();
    silent.add(guest);
    await waitFor(() => room.state.matchPausedBy === 'guest', 'paused for the guest', 3_500);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    await sleep(1_000);
    expect(room.state.matchResumeAt).toBe(0);

    silent.delete(guest);
    const stopBack = play(guest);
    // Its game still holds the room's question, and answers it now.
    guest.send('net.pause.position', { epoch: room.state.epoch, tick: 90 });
    await waitFor(() => room.state.matchResumeAt !== 0, 'the three beats', 3_000);
    await waitFor(() => room.state.matchPausedBy === '', 'the match goes on', 4_000);
    expect(room.state.pausedAt).toBe(0);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    stopOwner();
    stopBack();
  }, 20_000);

  it('only makes the match wait while a page runs an SDK that cannot stop on a common tick', async () => {
    const { room, owner, guest, play } = await running('per-seat', late);
    const stopOwner = play(owner);
    const stopGuest = play(guest);
    await sleep(1_500);
    stopGuest();
    await sleep(3_000);
    expect(room.state.matchPausedBy).toBe('');
    stopOwner();
  }, 15_000);
});
