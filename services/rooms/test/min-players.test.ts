import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* A game made for two or more never starts a match for one player, ready or forced. */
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

describe('minPlayers', () => {
  it('refuses a forced start by one ready player and takes it once two are connected', async () => {
    const room = await newRoom(harness.testServer, { protocol: 2, mode: 'per-seat', maxPlayers: 2, minPlayers: 2 });
    const owner = await connect(harness.testServer, room, 'owner', 'owner');
    owner.send('net.ready', { ready: true });
    await sleep(60);
    owner.send('net.start.request', { force: true });
    await sleep(100);
    expect(room.seatDrops.NOT_READY).toBe(1);
    expect(room.state.epoch).toBe('');

    const guest = await connect(harness.testServer, room, 'guest', 'player');
    guest.send('net.ready', { ready: true });
    await sleep(60);
    owner.send('net.start.request', {});
    await waitFor(() => room.state.epoch !== '', 'two players start the match');
  });

  it('lets one player start when the game names no minimum', async () => {
    const room = await newRoom(harness.testServer, { protocol: 2, mode: 'per-seat', maxPlayers: 2 });
    const owner = await connect(harness.testServer, room, 'owner', 'owner');
    owner.send('net.ready', { ready: true });
    await sleep(60);
    owner.send('net.start.request', {});
    await waitFor(() => room.state.epoch !== '', 'one player starts the match');
  });
});
