import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* The games of a match can only reach the common stop with everybody's input, so one missing player holds the others. */
const timings = { idleDisposeSec: 30, seatReconnectSec: 2 };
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

describe('the time to stop for a pause', () => {
  it('starts again for the others when a missing player is given up', async () => {
    const room = await newRoom(harness.testServer, {
      protocol: 2,
      mode: 'per-seat',
      maxPlayers: 3,
      startLeadMs: 500,
      timings,
    });
    const pages: Awaited<ReturnType<typeof connect>>[] = [];
    const stops: { epoch: string; tick: number }[] = [];
    for (const userId of ['owner', 'missing', 'third']) {
      const page = await connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
      page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
        page.send('net.pause.position', { epoch, tick: 20 });
      });
      page.onMessage('net.pause.prepare', (stop: { epoch: string; tick: number }) => stops.push(stop));
      pages.push(page);
    }
    const [owner, missing, third] = pages as [(typeof pages)[0], (typeof pages)[0], (typeof pages)[0]];
    owner.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'epoch minted');
    await waitFor(() => Date.now() > room.state.startAt + 100, 'under way', 2_000);
    const seat = (userId: string) => [...room.state.seats].find((row) => row.userId === userId)!;

    owner.send('match.pause.request', {});
    await waitFor(() => stops.length === 3, 'asked to stop', 3_000);
    // The check comes every two seconds: while he is missing, and one second after he is given up.
    await sleep(1_000);
    await missing.leave(false);
    await waitFor(() => seat('missing').forfeited, 'given up', 4_000);
    await sleep(1_400);
    for (const page of [owner, third]) page.send('net.pause.ack', stops[0]!);
    await sleep(1_000);

    for (const userId of ['owner', 'third'])
      expect(seat(userId), userId).toMatchObject({ connected: true, forfeited: false });
    expect(room.state.epoch).not.toBe('');
  }, 20_000);
});
