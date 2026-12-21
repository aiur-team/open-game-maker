import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* What `gm.net.requestEnd()` reaches: the room closes the match it names, once, for its primary seat only. */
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
    timings: { seatReconnectSec: 0.2 },
  });
  const owner = await connect(harness.testServer, room, 'owner', 'owner');
  const guest = await connect(harness.testServer, room, 'guest', 'player');
  const start = async (client: typeof owner) => {
    client.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'epoch minted');
    return room.state.epoch;
  };
  return { room, owner, guest, start };
}

describe('ending a match', () => {
  it('starts a second match, which neither a repeated nor a late call for the first one ends', async () => {
    const { room, owner, guest, start } = await running();
    const first = await start(owner);
    const ended = guest.waitForMessage('net.epoch.end');
    owner.send('net.end.request', { epoch: first });
    owner.send('net.end.request', { epoch: first });
    expect(await ended).toMatchObject({ epoch: first });
    expect(room.state.epoch).toBe('');

    const second = await start(owner);
    expect(second).not.toBe(first);
    await sleep(1_100);
    owner.send('net.end.request', { epoch: first });
    await sleep(60);
    expect(room.state.epoch).toBe(second);
  });

  it('takes the call from the next primary once the first one has left', async () => {
    const { room, owner, guest, start } = await running();
    const epoch = await start(owner);
    await sleep(550);
    guest.send('net.end.request', { epoch });
    await sleep(60);
    expect(room.state.epoch).toBe(epoch);

    await owner.leave(true);
    await waitFor(() => room.state.primarySeat === 1, 'guest is primary');
    await sleep(1_000);
    guest.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'match ended');
  });
});
