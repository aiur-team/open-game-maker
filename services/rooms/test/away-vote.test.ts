import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GameRoom, GameRoomOptions } from '../src/game-room.js';
import { type Harness, connect, newRoom, sleep, startHarness, waitFor } from './helpers.js';

/* Everybody who is there votes on going on without the players who are missing from a running match. */
type News = {
  epoch: string;
  away: { userId: string; name: string }[];
  voters: { userId: string; name: string; yes: boolean }[];
  opensAt: number;
};
let harness: Harness;
/** How far the room's clock is put forward. */
let aheadMs = 0;

beforeAll(async () => {
  harness = await startHarness();
});
beforeEach(() => {
  aheadMs = 0;
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + aheadMs);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await harness.testServer.cleanup();
});
afterAll(async () => {
  await harness.testServer.shutdown();
});

const seatOf = (room: GameRoom, userId: string) => [...room.state.seats].find((seat) => seat.userId === userId);
const givenUp = (room: GameRoom, userId: string) => seatOf(room, userId)?.forfeited;
const isPaused = (room: GameRoom) => room.state.matchPausedBy !== '' && room.state.matchResumeAt === 0;
const passes = async (seconds: number) => {
  aheadMs += seconds * 1_000;
  await sleep(60);
};
const goesOn = async (room: GameRoom) => {
  await waitFor(() => room.state.matchResumeAt > 0, 'the countdown', 3_000);
  expect(room.state.matchResumeAt - Date.now()).toBeGreaterThan(2_000);
  await waitFor(() => room.state.pausedAt === 0 && room.state.matchPausedBy === '', 'the match goes on', 5_000);
};

/** A page whose game answers as the SDK in it does. An `old` one does not know the vote. */
async function open(room: GameRoom, userId: string, old = false) {
  const page = await connect(harness.testServer, room, userId, userId === 'owner' ? 'owner' : 'player');
  const heard: News[] = [];
  let epoch = room.state.epoch;
  page.onMessage('net.start', (start: { epoch: string }) => (epoch = start.epoch));
  page.onMessage('net.pause.probe', (probe: { epoch: string }) =>
    page.send('net.pause.position', { epoch: probe.epoch, tick: 60 }),
  );
  page.onMessage('net.pause.prepare', (stop: unknown) => page.send('net.pause.ack', stop));
  page.onMessage('match.away', (news: News) => {
    heard.push(news);
    if (!old && heard.length === 1) page.send('match.away.vote', { epoch: news.epoch, yes: false });
  });
  return {
    page,
    news: () => heard.at(-1),
    votes: (yes = true) => page.send('match.away.vote', { epoch: epoch || room.state.epoch, yes }),
    putsAway: () => page.send('match.pause.request', { away: true }),
    /** What an older page's Resume says. */
    resumes: () => page.send('match.resume.request', {}),
    /** What a page says by itself when its player looks at it again. */
    isBack: () => page.send('match.pause.request', { away: false }),
    opensMenu: () => page.send('match.pause.request', {}),
    /** What a hidden page says: an ordinary pause first, and right after that it is away. */
    hides() {
      page.send('match.pause.request', {});
      page.send('match.pause.request', { away: true });
    },
    /** The page closes, or its connection breaks: the room cannot tell. */
    async drops() {
      await page.leave(false);
      await waitFor(() => seatOf(room, userId)?.connected === false, `${userId} is gone`);
    },
  };
}
type Player = Awaited<ReturnType<typeof open>>;

async function matchOf(
  names: string[],
  old: string[] = [],
  options: Partial<GameRoomOptions> = {},
  beforeStart?: (players: Record<string, Player>, room: Awaited<ReturnType<typeof newRoom>>) => Promise<void>,
) {
  const room = await newRoom(harness.testServer, {
    protocol: 2,
    mode: 'per-seat',
    initialPhase: 'playing',
    maxPlayers: 4,
    startLeadMs: 300,
    timings: { seatReconnectSec: 60 },
    ...options,
  });
  const players: Record<string, Player> = {};
  for (const name of ['owner', ...names]) players[name] = await open(room, name, old.includes(name));
  await beforeStart?.(players, room);
  players.owner!.page.send('net.start.request', { force: true });
  await waitFor(() => room.state.epoch !== '', 'the match starts');
  await waitFor(() => Date.now() > room.state.startAt + 50, 'the match runs');
  return { room, epoch: room.state.epoch, ...(players as Record<'owner' | 'ann' | 'ben' | 'cleo', Player>) };
}
const knows = (player: Player, voters: string[]) =>
  waitFor(
    () =>
      JSON.stringify(
        player
          .news()
          ?.voters.map(({ userId }) => userId)
          .sort(),
      ) === JSON.stringify([...voters].sort()),
    `${voters.join(' and ')} may vote`,
    3_000,
  );
const ticked = (player: Player) => player.news()!.voters.flatMap(({ userId, yes }) => (yes ? [userId] : []));

const WAYS = [
  ['puts the phone away', (player: Player) => player.putsAway()],
  ['closes the page or loses the connection', (player: Player) => player.drops()],
] as const;

describe.each(WAYS)('a player who %s', (_, goes) => {
  it('holds the match, and the others may vote after 10 seconds', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben']);
    const since = Date.now();
    await goes(ben);
    await knows(ann, ['ann', 'owner']);
    expect(ann.news()!.away).toEqual([{ userId: 'ben', name: expect.any(String) }]);
    expect(ann.news()!.opensAt - since).toBeGreaterThanOrEqual(10_000);
    expect(ann.news()!.opensAt - since).toBeLessThan(11_000);

    await passes(8);
    for (const player of [owner, ann]) player.votes();
    await sleep(200);
    expect(ticked(ann)).toEqual([]);
    expect(givenUp(room, 'ben')).toBe(false);
  });

  it('stops the clock of the room for as long as he is missing', async () => {
    const { room, ann, ben } = await matchOf(['ann', 'ben']);
    await goes(ben);
    await knows(ann, ['ann', 'owner']);
    await waitFor(() => room.state.pausedAt !== 0, 'the clock stops');
    const { startAt, pausedAt } = room.state;
    await passes(9);
    expect(room.state).toMatchObject({ startAt, pausedAt });
  });

  it('is out once everybody has ticked, and the match goes on after a countdown', async () => {
    const { room, epoch, owner, ann, ben } = await matchOf(['ann', 'ben']);
    await goes(ben);
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    ann.votes();
    await waitFor(() => ticked(owner).length === 1, 'the owner sees her tick');
    expect(ticked(owner)).toEqual(['ann']);
    await sleep(300);
    expect(givenUp(room, 'ben')).toBe(false);
    expect(isPaused(room)).toBe(true);

    owner.votes();
    await waitFor(() => givenUp(room, 'ben') === true, 'he is out');
    await goesOn(room);
    expect(room.state.epoch).toBe(epoch);
    expect(owner.news()).toMatchObject({ away: [], voters: [] });
  });

  it('is waited for as long as somebody has not ticked', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben'], [], { timings: { seatReconnectSec: 1 } });
    await goes(ben);
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    owner.votes();
    owner.votes(false);
    ann.votes();
    await sleep(3_500);
    expect(givenUp(room, 'ben')).toBe(false);
    expect(isPaused(room)).toBe(true);
    expect(ticked(owner)).toEqual(['ann']);
  });

  it('needs only the one tick of the other in a match for two', async () => {
    const { room, owner, ben } = await matchOf(['ben']);
    await goes(ben);
    await knows(owner, ['owner']);
    await passes(10.5);
    owner.votes();
    await waitFor(() => givenUp(room, 'ben') === true, 'he is out');
    await goesOn(room);
    expect(givenUp(room, 'owner')).toBe(false);
  });
});

describe('a missing player who comes back', () => {
  it('clears the ticks, and the match goes on after a countdown, although nobody else pressed anything', async () => {
    const { room, epoch, owner, ann, ben } = await matchOf(['ann', 'ben']);
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    ann.votes();
    await waitFor(() => ticked(owner).length === 1, 'a tick');
    ben.resumes();
    await waitFor(() => owner.news()!.away.length === 0, 'he is back');
    await goesOn(room);
    expect(givenUp(room, 'ben')).toBe(false);
    expect(room.state.epoch).toBe(epoch);
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    expect(ticked(owner)).toEqual([]);
  });

  it('needs nothing but his connection when that was all he had lost', async () => {
    const { room, owner, ben } = await matchOf(['ann', 'ben']);
    await ben.drops();
    await waitFor(() => owner.news()?.away.length === 1, 'he is missing');
    const back = await open(room, 'ben');
    await waitFor(() => owner.news()?.away.length === 0, 'the others hear that he is back');
    await goesOn(room);
    expect(seatOf(room, 'ben')).toMatchObject({ connected: true, forfeited: false });
    expect(back.news()?.away ?? []).toEqual([]);
  });

  it('is still away when only the connection of his sleeping phone is back', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben']);
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    await ben.drops();
    const page = await open(room, 'ben');
    await sleep(400);
    expect(owner.news()!.away.map(({ userId }) => userId)).toEqual(['ben']);
    expect(isPaused(room)).toBe(true);
    page.resumes();
    await goesOn(room);
  });

  it('finds his own pause when he had opened the menu before he went away', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben']);
    ben.opensMenu();
    await waitFor(() => isPaused(room), 'paused');
    await passes(1);
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    ben.isBack();
    await waitFor(() => owner.news()!.away.length === 0, 'he is back');
    await sleep(300);
    expect(room.state).toMatchObject({ matchPausedBy: 'ben', matchResumeAt: 0 });
  });
});

describe('absences that overlap, and a pause from the menu', () => {
  it.each(['drops', 'hides'] as const)('goes on once the last of two who %s is back', async (goes) => {
    const { room, owner, ben, cleo } = await matchOf(['ann', 'ben', 'cleo']);
    const back = async (name: 'ben' | 'cleo', player: Player) =>
      goes === 'drops' ? void (await open(room, name)) : player.isBack();
    await ben[goes]();
    await waitFor(() => owner.news()?.away.length === 1, 'ben is missing');
    await back('ben', ben);
    await waitFor(() => owner.news()!.away.length === 0, 'ben is back');
    await cleo[goes]();
    await waitFor(() => owner.news()!.away.length === 1, 'cleo is missing');
    await back('cleo', cleo);
    await goesOn(room);
  });

  it('goes on once the last of two who dropped is given up, though nobody can vote', async () => {
    const names = ['ann', 'ben', 'cleo'];
    const { room, ben, cleo } = await matchOf(names, ['owner', ...names], { timings: { seatReconnectSec: 2 } });
    await ben.drops();
    await waitFor(() => room.state.matchPausedBy === 'ben', 'ben holds the match');
    await cleo.drops();
    await open(room, 'ben', true);
    await waitFor(() => givenUp(room, 'cleo') === true, 'cleo is out', 4_000);
    expect(givenUp(room, 'ben')).toBe(false);
    await goesOn(room);
  });

  it('goes on once a player is back who was away before a match from the editor began', async () => {
    const { room, ben } = await matchOf(['ann', 'ben'], [], { initialPhase: 'editing' }, async (players, room) => {
      players.owner!.page.send('phase', { to: 'playing' });
      await waitFor(() => room.state.phase === 'playing', 'the game is opened from the editor');
      players.ben!.putsAway();
      await waitFor(() => room.state.matchPausedBy === 'ben', 'ben is away');
    });
    await waitFor(() => isPaused(room), 'the match waits');
    ben.isBack();
    await goesOn(room);
  });

  it('keeps the pause of a player who is there when the other one of two comes back', async () => {
    const { room, owner, ben } = await matchOf(['ben']);
    owner.opensMenu();
    await waitFor(() => isPaused(room), 'paused');
    ben.hides();
    await waitFor(() => owner.news()?.away.length === 1, 'he is missing');
    ben.isBack();
    await waitFor(() => owner.news()!.away.length === 0, 'he is back');
    await sleep(500);
    expect(room.state).toMatchObject({ matchPausedBy: 'owner', matchResumeAt: 0 });
    owner.resumes();
    await goesOn(room);
  });

  it('keeps the pause of a player whose own connection breaks for a moment', async () => {
    const { room, ann, owner } = await matchOf(['ann', 'ben']);
    ann.opensMenu();
    await waitFor(() => isPaused(room), 'paused');
    await ann.drops();
    const back = await open(room, 'ann');
    await waitFor(() => owner.news()?.away.length === 0, 'she is back');
    await sleep(500);
    expect(room.state).toMatchObject({ matchPausedBy: 'ann', matchResumeAt: 0 });
    back.resumes();
    await goesOn(room);
  });

  it('goes on by itself after a page that was hidden without its menu', async () => {
    const { room, owner, ben } = await matchOf(['ann', 'ben']);
    ben.hides();
    await waitFor(() => owner.news()?.away.length === 1, 'he is missing');
    await sleep(600);
    ben.isBack();
    await goesOn(room);
  });
});

describe('who counts', () => {
  it('leaves out a voter who goes away himself, and gives up only who has been away for 10 seconds', async () => {
    const { room, owner, ann, ben, cleo } = await matchOf(['ann', 'ben', 'cleo']);
    ben.putsAway();
    await knows(ann, ['ann', 'cleo', 'owner']);
    await passes(10.5);
    owner.votes();
    ann.votes();
    await waitFor(() => ticked(owner).length === 2, 'two ticks');
    cleo.putsAway();
    await waitFor(() => owner.news()!.away.length === 2, 'cleo is missing too');
    // A blip is no yes: she counts for five more seconds.
    await passes(3);
    await sleep(1_100);
    expect(givenUp(room, 'ben')).toBe(false);
    await passes(1);
    await waitFor(() => givenUp(room, 'ben') === true, 'ben is out', 3_000);
    expect(givenUp(room, 'cleo')).toBe(false);
    expect(isPaused(room)).toBe(true);
    expect(owner.news()!.away.map(({ userId }) => userId)).toEqual(['cleo']);
    expect(ticked(owner)).toEqual([]);
    cleo.resumes();
    await goesOn(room);
  });

  it('sends out everybody who has been away for 10 seconds with one vote', async () => {
    const { room, owner, ann, ben, cleo } = await matchOf(['ann', 'ben', 'cleo']);
    ben.putsAway();
    await cleo.drops();
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    owner.votes();
    ann.votes();
    await waitFor(() => givenUp(room, 'ben') === true && givenUp(room, 'cleo') === true, 'both are out');
    await goesOn(room);
  });

  it('does not wait for the tick of an older page, which cannot vote', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben'], ['ann']);
    ben.putsAway();
    await knows(owner, ['owner']);
    await sleep(300);
    expect(owner.news()!.voters).toHaveLength(1);
    await passes(10.5);
    ann.resumes();
    await sleep(300);
    expect(givenUp(room, 'ben')).toBe(false);
    owner.votes();
    await waitFor(() => givenUp(room, 'ben') === true, 'he is out');
    await goesOn(room);
  });

  it('leaves the old limits to a match in which nobody can vote', async () => {
    const { room, owner, ben } = await matchOf(['ann', 'ben'], ['owner', 'ann', 'ben']);
    ben.putsAway();
    await waitFor(() => isPaused(room), 'paused');
    owner.resumes();
    await sleep(200);
    expect(givenUp(room, 'ben')).toBe(false);
    await passes(61);
    owner.resumes();
    await waitFor(() => givenUp(room, 'ben') === true, 'he is out');
    await goesOn(room);
  });

  it('ignores a tick for another match, and one of a player who is missing himself', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben']);
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    owner.page.send('match.away.vote', { epoch: `${room.state.epoch}x`.slice(1), yes: true });
    ben.votes();
    ann.votes();
    await sleep(300);
    expect(ticked(ann)).toEqual(['ann']);
    expect(givenUp(room, 'ben')).toBe(false);
  });
});

describe('what stays as it was', () => {
  it('takes no vote about a player who opened the menu', async () => {
    const { room, owner, ann } = await matchOf(['ann', 'ben']);
    ann.page.send('match.pause.request', {});
    await waitFor(() => isPaused(room), 'paused');
    await passes(30);
    await sleep(1_100);
    expect(owner.news()).toBeUndefined();
    expect(room.state.matchPausedBy).toBe('ann');
  });

  it('ends that pause too when everybody, the one who paused included, votes to go on', async () => {
    const { room, owner, ann, ben } = await matchOf(['ann', 'ben']);
    ann.page.send('match.pause.request', {});
    await waitFor(() => isPaused(room), 'paused');
    ben.putsAway();
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    ann.votes();
    owner.votes();
    await waitFor(() => givenUp(room, 'ben') === true, 'he is out');
    await goesOn(room);
  });

  it('takes no vote in the lobby', async () => {
    const room = await newRoom(harness.testServer, { protocol: 2, mode: 'per-seat', initialPhase: 'playing' });
    const owner = await open(room, 'owner');
    const ann = await open(room, 'ann');
    ann.putsAway();
    await sleep(300);
    expect(owner.news()).toBeUndefined();
  });

  it('gives a player who was voted out his seat back in the lobby after the match', async () => {
    const { room, epoch, owner, ann, ben } = await matchOf(['ann', 'ben']);
    await ben.drops();
    await knows(ann, ['ann', 'owner']);
    await passes(10.5);
    owner.votes();
    ann.votes();
    await goesOn(room);
    owner.page.send('net.end.request', { epoch });
    await waitFor(() => room.state.epoch === '', 'the match is over');
    await open(room, 'ben');
    await waitFor(() => seatOf(room, 'ben')?.connected === true, 'he is back in the lobby');
    expect(seatOf(room, 'ben')).toMatchObject({ seat: 2, forfeited: false });
  });
});
