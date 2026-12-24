import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* The app has closed one player's game: his page stays connected, and only his game is silent (#3736). */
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

async function match() {
  const timings = { idleDisposeSec: 30, seatReconnectSec: 2, seatSilentSec: 1 };
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    maxPlayers: 3,
    startLeadMs: 500,
    timings,
  });
  const players = [];
  for (const userId of ['owner', 'closed', 'third']) {
    const page = await connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
    const player = { page, running: true, tick: 20 };
    page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) => {
      if (player.running) page.send('net.pause.position', { epoch, tick: player.tick });
    });
    page.onMessage('net.pause.prepare', (stop: { epoch: string; tick: number }) => {
      if (player.running) page.send('net.pause.ack', stop);
    });
    players.push(player);
  }
  const [owner, closed, third] = players as [Player, Player, Player];
  type Player = (typeof players)[number];
  owner.page.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'epoch minted');
  const timer = setInterval(() => {
    for (const { page, running } of players)
      if (running) page.send('net.checksum', { epoch: room.state.epoch, scope: 'shared', tick: 1, sum: 1 });
  }, 200);
  await waitFor(() => Date.now() > room.state.startAt + 100, 'under way', 2_000);
  const seat = () => [...room.state.seats].find((row) => row.userId === 'closed')!;
  return { room, owner, closed, third, seat, stop: () => clearInterval(timer) };
}

describe('a player whose game the app has closed', () => {
  it('is given up although his page has paused the match', async () => {
    const { room, owner, closed, third, seat, stop } = await match();
    // Every game has answered one pause before, so the room knows that it can.
    owner.page.send('match.pause.request', {});
    await waitFor(() => room.state.pausedAt !== 0, 'first pause', 3_000);
    owner.page.send('match.resume.request', {});
    await waitFor(() => room.state.matchPausedBy === '' && room.state.pausedAt === 0, 'plays again', 6_000);

    closed.running = false;
    closed.page.send('match.pause.request', {});
    await waitFor(() => room.state.matchPausedBy === 'closed', 'paused by him');
    await sleep(500);
    third.page.send('match.resume.request', {});
    await waitFor(() => seat().forfeited, 'given up', 9_000);
    await waitFor(() => room.state.matchPausedBy === '', 'the others play on', 6_000);
    stop();
    expect([...room.state.seats].filter((row) => row.connected && !row.forfeited)).toHaveLength(2);
  }, 30_000);
});
