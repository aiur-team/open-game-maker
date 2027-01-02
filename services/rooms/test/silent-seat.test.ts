import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/*
 * A per-seat match waits for every seat's input, so a page that froze with its socket still open would hold the other
 * player for good (#3379). The room sends it away, and the ordinary rejoin window decides the match.
 */
const timings = { idleDisposeSec: 30, seatReconnectSec: 2, seatSilentSec: 1 };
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

async function running(mode: 'per-seat' | 'host') {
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
