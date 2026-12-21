import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* The other player must never wait without end for a seat whose game is gone (#3379). */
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

async function running() {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    maxPlayers: 2,
    startLeadMs: 500,
    timings,
  });
  const owner = await connect(harness.testServer, room, 'owner', 'owner');
  const guest = await connect(harness.testServer, room, 'guest', 'player');
  const start = async () => {
    owner.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'epoch minted');
    return room.state.epoch;
  };
  const play = setInterval(() => {
    owner.send('net.checksum', { epoch: room.state.epoch || 'none', scope: 'shared', tick: 1, sum: 1 });
  }, 300);
  const seat = () => [...room.state.seats].find((row) => row.seat === 1)!;
  return { room, owner, guest, start, seat, stop: () => clearInterval(play) };
}

describe('a seat whose game is gone', () => {
  it('forfeits although its page keeps connecting again', async () => {
    const { room, start, seat, stop } = await running();
    await start();
    await waitFor(() => !seat().connected, 'guest sent away', 6_000);
    await connect(harness.testServer, room, 'guest', 'player');
    expect(seat().connected).toBe(true);
    await waitFor(() => seat().forfeited, 'guest forfeited', 4_000);
    stop();
  }, 15_000);

  it('does not hold the next match when it left on the result screen', async () => {
    const { room, owner, guest, start, seat, stop } = await running();
    const epoch = await start();
    await sleep(600);
    await guest.leave(false);
    await waitFor(() => !seat().connected, 'guest offline');
    owner.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match ended');
    await start();
    await waitFor(() => seat().forfeited, 'guest forfeited', 5_000);
    stop();
  }, 15_000);
});
