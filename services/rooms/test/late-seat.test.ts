import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/*
 * A line that stands still keeps its socket open, and the match froze for ten seconds with nothing but a name at the top
 * edge (#3881). Now it stops in the same pause as for a lost connection.
 */
const timings = { idleDisposeSec: 30, seatReconnectSec: 20, seatSilentSec: 10, seatLateSec: 1 };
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

async function running(changed: Partial<typeof timings> = {}) {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    maxPlayers: 2,
    startLeadMs: 500,
    timings: { ...timings, ...changed },
    mode: 'per-seat',
  });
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

async function match(changed?: Partial<typeof timings>) {
  const game = await running(changed);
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

const names = (holds: unknown) => [...(holds as { matchAwayHolds: Map<string, number> }).matchAwayHolds.keys()];

describe('a connected seat that is late', () => {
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

  it('opens the vote again, and never takes the seat, when its line comes back for a moment only', async () => {
    const { room, guest, seat, silent, stopOwner, stopGuest } = await match();
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    guest.send('net.checksum', { epoch: room.state.epoch, scope: 'shared', tick: 2, sum: 1 });
    await waitFor(() => !names(room).includes('guest'), 'the guest is heard', 1_000);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest again', 4_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    stopOwner();
  }, 20_000);

  it('stops the match again when its line dies during the three beats', async () => {
    const { room, guest, play, silent, stopOwner, stopGuest } = await match();
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    silent.delete(guest);
    const stopBack = play(guest);
    guest.send('net.pause.position', { epoch: room.state.epoch, tick: 90 });
    await waitFor(() => room.state.matchResumeAt !== 0, 'the three beats', 3_000);
    stopBack();
    silent.add(guest);
    await waitFor(() => room.state.matchPausedBy === '', 'the match goes on', 4_000);
    // At once would be too early: the countdown is no silence.
    await sleep(500);
    expect(room.state.matchPausedBy).toBe('');
    await waitFor(() => room.state.matchPausedBy === 'guest', 'stops for the guest again', 4_000);
    stopOwner();
  }, 25_000);

  it('does not hold the next match for somebody the last one waited for', async () => {
    const { room, owner, guest, silent, stopOwner, stopGuest } = await match();
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    const { epoch } = room.state;
    owner.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'the match ends');
    owner.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '' && room.state.epoch !== epoch, 'the next match');
    for (const page of [owner, guest]) page.send('net.pause.position', { epoch: room.state.epoch, tick: 0 });
    await sleep(900);
    expect(room.state.matchPausedBy).toBe('');
    stopOwner();
  }, 15_000);

  it('only makes the match wait until every page runs an SDK that can stop on a common tick', async () => {
    const { room, owner, guest, play } = await running();
    const stopOwner = play(owner);
    const stopGuest = play(guest);
    await sleep(1_500);
    stopGuest();
    await sleep(3_000);
    expect(room.state.matchPausedBy).toBe('');
    for (const page of [owner, guest]) page.send('net.pause.position', { epoch: room.state.epoch, tick: 0 });
    await waitFor(() => room.state.matchPausedBy === 'guest', 'paused for the guest', 3_500);
    stopOwner();
  }, 15_000);
});

describe('a match that waits for a late seat', () => {
  it('gives a seat that was heard again the whole time to answer', async () => {
    const { room, guest, seat, silent, stopOwner, stopGuest } = await match({ seatReconnectSec: 4 });
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    // The room asked when it stopped, and its time for an answer ends half a second after this word.
    await sleep(3_500);
    guest.send('net.checksum', { epoch: room.state.epoch, scope: 'shared', tick: 2, sum: 1 });
    await sleep(1_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    stopOwner();
  }, 20_000);

  /** A second page of the guest, which answers the room. */
  async function secondPage(room: Awaited<ReturnType<typeof match>>['room']) {
    const page = await connect(harness.testServer, room, 'guest', 'player');
    const { epoch } = room.state;
    page.onMessage('net.pause.probe', () => page.send('net.pause.position', { epoch, tick: 90 }));
    page.onMessage('net.pause.prepare', ({ tick }: { tick: number }) => page.send('net.pause.ack', { epoch, tick }));
    page.send('net.pause.position', { epoch, tick: 0 });
    page.send('match.pause.request', { away: true });
    return page;
  }

  it('goes on with another page of the same player, and with the frozen one once that is heard again', async () => {
    const { room, guest, play, seat, silent, stopOwner, stopGuest } = await match();
    const other = await secondPage(room);
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    other.send('match.pause.request', { away: false });
    const stopOther = play(other);
    await waitFor(() => room.state.matchPausedBy === '', 'the match goes on', 5_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });

    silent.delete(guest);
    const stopBack = play(guest);
    await sleep(500);
    stopOther();
    await other.leave();
    await sleep(500);
    expect(room.state.matchPausedBy).toBe('');
    stopBack();
    stopOwner();
  }, 20_000);

  it('takes a page that hides for no menu, also with a second page open', async () => {
    const { room, guest, stopOwner, stopGuest } = await match();
    await secondPage(room);
    await sleep(1_000);
    guest.send('match.pause.request', {});
    guest.send('match.pause.request', { away: true });
    await waitFor(() => room.state.matchPausedBy === 'guest', 'paused for the guest', 2_000);
    await sleep(500);
    guest.send('match.pause.request', { away: false });
    await waitFor(() => room.state.matchPausedBy === '', 'the match goes on', 6_000);
    stopGuest();
    stopOwner();
  }, 20_000);

  it('keeps the match stopped for a menu that was opened while it waited', async () => {
    const { room, owner, guest, play, silent, stopOwner, stopGuest } = await match();
    await sleep(1_500);
    stopGuest();
    silent.add(guest);
    await waitFor(() => names(room).includes('guest'), 'waits for the guest', 4_000);
    owner.send('match.pause.request', {});
    await sleep(200);
    silent.delete(guest);
    const stopBack = play(guest);
    guest.send('net.pause.position', { epoch: room.state.epoch, tick: 90 });
    await waitFor(() => room.state.matchPausedBy === 'owner', 'the pause is the menu of the owner', 2_000);
    await sleep(500);
    expect(room.state.matchResumeAt).toBe(0);
    owner.send('match.resume.request', {});
    await waitFor(() => room.state.matchPausedBy === '', 'the match goes on', 5_000);
    stopBack();
    stopOwner();
  }, 20_000);
});
