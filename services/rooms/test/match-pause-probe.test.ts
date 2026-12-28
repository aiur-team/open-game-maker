import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

let harness: Harness;

describe('match pause probe', () => {
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterEach(async () => {
    await harness.testServer.cleanup();
  });
  afterAll(async () => {
    await harness.testServer.shutdown();
  });

  it('waits for a slow probe answer from a seat whose SDK announced the barrier', async () => {
    const room = await newRoom(harness.testServer, {
      protocol: 2,
      mode: 'per-seat',
      maxPlayers: 2,
      startLeadMs: 500,
      timings: { seatReconnectSec: 5 },
    });
    const owner = await connect(harness.testServer, room, 'owner', 'owner');
    const slow = await connect(harness.testServer, room, 'p1', 'player');
    owner.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'epoch');
    // What an SDK that answers probes sends when the match starts.
    slow.send('net.pause.position', { epoch: room.state.epoch, tick: 0 });
    await sleep(600);
    owner.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
      owner.send('net.pause.position', { epoch, tick: 40 });
    });
    const legacyPause = vi.fn();
    slow.onMessage('net.pause', legacyPause);
    // A starved CPU holds the answer past the two seconds an SDK that predates the barrier gets.
    slow.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
      setTimeout(() => slow.send('net.pause.position', { epoch, tick: 60 }), 2_500);
    });
    const prepared = slow.waitForMessage('net.pause.prepare', 6_000);
    owner.send('match.pause.request', {});
    expect((await prepared).tick).toBeGreaterThan(60);
    expect(legacyPause).not.toHaveBeenCalled();
    expect(room.state.seats[1].connected).toBe(true);
  });

  it('asks again after a late answer, so that the match stops close to where its games stand', async () => {
    const room = await newRoom(harness.testServer, { protocol: 2, mode: 'per-seat', maxPlayers: 2, startLeadMs: 500 });
    const owner = await connect(harness.testServer, room, 'owner', 'owner');
    const phone = await connect(harness.testServer, room, 'p1', 'player');
    owner.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'epoch');
    await sleep(600);
    // Behind the pause card the games stand still from the first question on. The phone hangs for a moment, once.
    let hangsMs = 1_200;
    for (const page of [owner, phone]) {
      page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
        const answer = () => page.send('net.pause.position', { epoch, tick: 30 });
        if (page === owner || hangsMs === 0) return answer();
        setTimeout(answer, hangsMs);
        hangsMs = 0;
      });
    }
    const prepared = owner.waitForMessage('net.pause.prepare', 4_000);
    owner.send('match.pause.request', {});
    expect((await prepared).tick).toBeLessThan(70);
  });
});
