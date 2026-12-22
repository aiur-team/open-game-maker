import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* A pause holds a match. The lobby before and after it belongs to everybody in it (#3980). */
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

type Page = Awaited<ReturnType<typeof connect>>;

/** The room a game makes for its friends. It is in phase `playing` from the start, also in its lobby. */
const newMatchRoom = (overrides: Partial<GameRoomOptions> = {}) =>
  newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 200,
    ...overrides,
  });

/** A page whose game runs: it says where it stands and stops at the common tick. */
async function open(room: GameRoom, userId: string): Promise<Page> {
  const page = await connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
  page.onMessage('net.pause.probe', ({ epoch }: { epoch: string }) =>
    page.send('net.pause.position', { epoch, tick: 20 }),
  );
  page.onMessage('net.pause.prepare', (boundary: object) => page.send('net.pause.ack', boundary));
  return page;
}

/** What a page sends when its player looks at something else, locks his phone or opens the link again. */
function goAway(page: Page): void {
  page.send('match.pause.request', {});
  page.send('match.pause.request', { away: true });
}

const resume = (page: Page) => page.send('match.resume.request', {});
const ready = (page: Page) => page.send('net.ready', { ready: true });
const isReady = (room: GameRoom, userId: string) =>
  [...room.state.seats].some((seat) => seat.userId === userId && seat.ready);

/** The host presses Start once everybody is ready. Returns when the match is under way. */
async function start(room: GameRoom, host: Page): Promise<void> {
  await waitFor(() => [...room.state.seats].every((seat) => seat.userId === '' || seat.ready), 'everybody ready');
  host.send('net.start.request', {});
  await waitFor(() => room.state.epoch !== '', 'match started');
  await waitFor(() => Date.now() > room.state.startAt + 100, 'match under way', 2_000);
}

async function play(room: GameRoom, host: Page, ...friends: Page[]): Promise<void> {
  for (const page of [host, ...friends]) ready(page);
  await start(room, host);
}

async function endMatch(room: GameRoom, host: Page): Promise<void> {
  host.send('net.end.request', { epoch: room.state.epoch });
  await waitFor(() => room.state.epoch === '', 'match ended');
}

const pause = (room: GameRoom) => ({ by: room.state.matchPausedBy, held: room.state.pausedAt !== 0 });
const none = { by: '', held: false };

describe('the lobby while a player is away', () => {
  it('is free before the first match, when the host sends the link', async () => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    goAway(host);
    await sleep(60);
    const friend = await open(room, 'friend');
    const cards = vi.fn();
    friend.onMessage('match.pause', cards);
    ready(friend);
    await waitFor(() => isReady(room, 'friend'), 'friend ready');
    expect(pause(room)).toEqual(none);

    resume(host);
    ready(host);
    await start(room, host);
    expect(pause(room)).toEqual(none);
    expect(cards).not.toHaveBeenCalled();
  });

  it('is free after a match, when his old page wakes up and he opens the link again', async () => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    const asleep = await open(room, 'friend');
    await play(room, host, asleep);
    goAway(asleep);
    await waitFor(() => room.state.matchPausedBy === 'friend', 'match paused');
    await asleep.leave(false);
    await waitFor(() => room.state.seats[1].forfeited, 'friend gone too long');
    await endMatch(room, host);

    const cards = vi.fn();
    host.onMessage('match.pause', cards);
    const woken = await open(room, 'friend');
    goAway(woken);
    await sleep(60);
    const link = await open(room, 'friend');
    await woken.leave(false);
    expect(pause(room)).toEqual(none);

    await play(room, host, link);
    expect(pause(room)).toEqual(none);
    expect(cards).not.toHaveBeenCalled();
  });

  it('is free when the match ends without him', async () => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    const friend = await open(room, 'friend');
    await play(room, host, friend);
    goAway(friend);
    await waitFor(() => room.state.matchPausedBy === 'friend', 'match paused');
    const cards = vi.fn();
    host.onMessage('match.pause', cards);
    await endMatch(room, host);
    await sleep(60);
    expect(pause(room)).toEqual(none);
    expect(cards).not.toHaveBeenCalled();
  });
});

describe('the match after a player left the lobby', () => {
  it('starts paused when he pressed Ready before, until he resumes', async () => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    const friend = await open(room, 'friend');
    ready(friend);
    await waitFor(() => isReady(room, 'friend'), 'friend ready');
    goAway(friend);
    await sleep(60);
    expect(pause(room)).toEqual(none);

    ready(host);
    await start(room, host);
    await waitFor(() => room.state.pausedAt !== 0, 'match held', 2_000);
    expect(pause(room)).toEqual({ by: 'friend', held: true });
    resume(host);
    await sleep(60);
    expect(room.state.matchResumeAt).toBe(0);
    resume(friend);
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on', 4_500);
    expect(pause(room)).toEqual(none);
  });

  it('starts paused for the one who is still away when another comes back during the countdown', async () => {
    const room = await newMatchRoom({ startLeadMs: 500 });
    const host = await open(room, 'owner');
    const first = await open(room, 'friend');
    const second = await open(room, 'third');
    for (const page of [host, first, second]) ready(page);
    for (const page of [first, second]) goAway(page);
    await waitFor(() => isReady(room, 'friend') && isReady(room, 'third'), 'friends ready');
    await sleep(60);
    host.send('net.start.request', {});
    await waitFor(() => room.state.epoch !== '', 'match started');
    resume(first);
    await waitFor(() => room.state.pausedAt !== 0, 'match held', 2_000);
    expect(pause(room)).toEqual({ by: 'third', held: true });
  });

  it.each([
    ['resumes on his page', async (_room: GameRoom, page: Page) => (resume(page), page)],
    ['presses Ready', async (_room: GameRoom, page: Page) => (ready(page), page)],
    ['opens the link again', async (room: GameRoom) => open(room, 'friend')],
  ])('starts without a pause when he %s', async (_how, comeBack) => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    const page = await open(room, 'friend');
    goAway(page);
    await sleep(60);
    const back = await comeBack(room, page);
    await sleep(60);
    /* Forced, so that only what he did to come back counts. */
    host.send('net.start.request', { force: true });
    await waitFor(() => room.state.epoch !== '', 'match started');
    await waitFor(() => Date.now() > room.state.startAt + 100, 'match under way', 2_000);
    expect(pause(room)).toEqual(none);
    expect(back.connection.isOpen).toBe(true);
  });

  it('starts without a pause when only a page he left behind for a newer one closes', async () => {
    const room = await newMatchRoom();
    const host = await open(room, 'owner');
    const old = await open(room, 'friend');
    const link = await open(room, 'friend');
    ready(link);
    await waitFor(() => isReady(room, 'friend'), 'friend ready');
    goAway(old);
    await old.leave(false);
    expect(pause(room)).toEqual(none);

    ready(host);
    await start(room, host);
    expect(pause(room)).toEqual(none);
  });
});

describe('a pause that has to hold without a match', () => {
  it.each([
    ['a game that runs on one page', { mode: 'host' }],
    ['a room opened from the editor', { initialPhase: 'editing' }],
  ] as const)('holds %s until its player resumes', async (_what, options) => {
    const room = await newMatchRoom(options);
    const host = await open(room, 'owner');
    const friend = await open(room, 'friend');
    host.send('phase', { to: 'playing' });
    await waitFor(() => room.state.phase === 'playing', 'playing');
    goAway(host);
    await waitFor(() => room.state.matchPausedBy === 'owner', 'paused');
    resume(friend);
    await sleep(60);
    expect(room.state.matchResumeAt).toBe(0);
    resume(host);
    await waitFor(() => room.state.matchPausedBy === '', 'going on', 4_500);
  });
});

describe('a player who is away from a running match', () => {
  it.each([2, 3])('holds a match of %i until he resumes, also from a new page', async (players) => {
    const room = await newMatchRoom({ timings: { seatReconnectSec: 5 } });
    const host = await open(room, 'owner');
    const friend = await open(room, 'friend');
    const others = players === 3 ? [await open(room, 'third')] : [];
    await play(room, host, friend, ...others);
    goAway(friend);
    await waitFor(() => room.state.pausedAt !== 0, 'match held', 2_000);
    await friend.leave(false);
    const link = await open(room, 'friend');
    for (const page of [host, ...others]) resume(page);
    await sleep(200);
    expect(pause(room)).toEqual({ by: 'friend', held: true });
    expect(room.state.matchResumeAt).toBe(0);

    resume(link);
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on', 4_500);
    expect(pause(room)).toEqual(none);
  });

  it.each([2, 3])('gives his place in a match of %i up when his phone stays asleep', async (players) => {
    const room = await newMatchRoom({ timings: { seatReconnectSec: 1 } });
    const host = await open(room, 'owner');
    const friend = await open(room, 'friend');
    const others = players === 3 ? [await open(room, 'third')] : [];
    await play(room, host, friend, ...others);
    goAway(friend);
    await friend.leave(false);
    await sleep(600);
    expect(room.state.matchPausedBy).toBe('friend');
    expect(room.state.seats[1].forfeited).toBe(false);
    await waitFor(() => room.state.seats[1].forfeited, 'his place given up');
    await waitFor(() => room.state.matchPausedBy === '', 'match goes on without him', 6_000);
    expect(room.state.epoch).not.toBe('');
    expect(pause(room)).toEqual(none);
  });
});
