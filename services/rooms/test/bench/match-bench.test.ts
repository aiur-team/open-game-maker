import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type BenchPage, createMatchBench, differences } from './match-bench.js';

vi.mock('../../../../packages/iframe-bridge/dist/index.js', () => import('./game-wire.js'));

/* Whole matches with the real room, the app's real room client and the real game SDK, on a clock of their own (#4008). */
let bench: ReturnType<typeof createMatchBench>;
beforeEach(() => void (bench = createMatchBench()));
afterEach(() => bench.dispose());

/** Each player presses his button in a rhythm of his own. */
async function enter(...names: string[]): Promise<BenchPage[]> {
  const pages: BenchPage[] = [];
  for (const [at, name] of names.entries()) {
    const page = await bench.open(name);
    page.press((now) => now % (700 + 200 * at) < 90);
    pages.push(page);
  }
  return pages;
}
const seat = (userId: string) => [...bench.room.state.seats].find((row) => row.userId === userId);

/** From here on every page plays on, and the same match as the first one. */
async function expectOneMatch(...pages: BenchPage[]) {
  const from = Math.max(...pages.map((page) => page.tick));
  await bench.run(3_000);
  for (const page of pages) expect(page.tick).toBeGreaterThan(from + 100);
  for (const page of pages.slice(1)) expect(differences(pages[0]!, page, from + 60)).toEqual([]);
}

it('plays one match on every page, also after a pause', async () => {
  const [host, guest] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
  await bench.start();
  guest.hide();
  await bench.run(3_000);
  expect(bench.room.state.matchPausedBy).toBe('guest');
  guest.show();
  await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
  await expectOneMatch(host, guest);
  expect(differences(host, guest)).toEqual([]);
});

describe('a page that is loaded anew', () => {
  it.each([2_000, 2_750, 3_500])('takes the match over that was paused after %i ms', async (ms) => {
    const [host, guest] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
    await bench.start(ms);
    guest.hide();
    await bench.run(2_000);
    const back = await bench.reload(guest);
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 10_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    await expectOneMatch(host, back);
  });

  it('brings a friend back who missed the last input of the page before it', async () => {
    const [host, guest, third] = (await enter('host', 'guest', 'third')) as [BenchPage, BenchPage, BenchPage];
    await bench.start(1_000);
    const lost = guest.connection;
    guest.loseNetwork();
    bench.notices(lost);
    await bench.run(1_000);
    const again = await bench.reload(host);
    guest.findNetwork();
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 10_000);
    await bench.run(2_000);
    await expectOneMatch(again, guest, third);
  });
});

describe('a page that misses the resume', () => {
  /** The host resumes while his friend has no network, and the friend is back before the room has noticed. */
  async function missedResume() {
    const [host, guest] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
    await bench.start();
    host.pause();
    await bench.run(1_000);
    const lost = guest.connection;
    guest.loseNetwork();
    host.resume();
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
    guest.findNetwork();
    await bench.run(500);
    return [host, guest, lost] as const;
  }

  it('plays on as soon as it is back', async () => {
    const [host, guest] = await missedResume();
    await expectOneMatch(host, guest);
  });

  it('keeps its seat when somebody opens the menu right then', async () => {
    const [host, guest, lost] = await missedResume();
    host.pause();
    await bench.run(3_000);
    bench.notices(lost);
    await bench.run(40_000);
    host.resume();
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    await expectOneMatch(host, guest);
  });
});

describe('a player with two pages in sight', () => {
  /** He plays on the first one, and opens the second in the middle of the match. */
  async function twoPages() {
    const [host, phone] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
    await bench.start();
    const laptop = await bench.open('guest');
    laptop.press((now) => now % 500 < 250);
    await bench.run(2_000);
    return { host, phone, laptop };
  }

  it('plays on the one he played on, and the other one stands still and offers Resume', async () => {
    const { host, phone, laptop } = await twoPages();
    const stands = laptop.tick;
    await expectOneMatch(host, phone);
    expect(differences(host, phone)).toEqual([]);
    expect(laptop.tick).toBe(stands);
    expect(laptop.store.getState().matchPause).toMatchObject({ by: 'guest', name: 'guest' });
    expect(phone.store.getState().matchPause).toBeUndefined();
  });

  it.each([0, 10_000])(
    'goes on with the match on the other one when he presses Resume there after %i ms',
    async (ms) => {
      const { host, phone, laptop } = await twoPages();
      await bench.run(ms);
      laptop.resume();
      await bench.run(3_000);
      await expectOneMatch(host, laptop);
      expect(laptop.store.getState().matchPause).toBeUndefined();
      expect(phone.store.getState().matchPause).toMatchObject({ by: 'guest' });
      phone.resume();
      await bench.run(3_000);
      await expectOneMatch(host, phone);
    },
  );

  it('plays on the page where he was ready, when both were open at the start', async () => {
    const [host, idle, ready] = (await enter('host', 'guest', 'guest')) as [BenchPage, BenchPage, BenchPage];
    ready.client.send({ t: 'net.ready', ready: true });
    await bench.start();
    await expectOneMatch(host, ready);
    expect(differences(host, ready)).toEqual([]);
    expect(idle.store.getState().matchPause).toMatchObject({ by: 'guest' });
  });

  it.each(['closes', 'leaves'])('goes on with the match on the other one when he %s the first', async (how) => {
    const { host, phone, laptop } = await twoPages();
    if (how === 'closes') void phone.client.leave(false, false);
    else phone.hide();
    await bench.run(3_000);
    await expectOneMatch(host, laptop);
    expect(bench.room.state.matchPausedBy).toBe('');
  });

  it('stops and goes on for everybody while the other page stands by', async () => {
    const { host, phone, laptop } = await twoPages();
    host.pause();
    await bench.run(2_000);
    expect(laptop.store.getState().matchPause).toMatchObject({ by: 'host' });
    laptop.resume();
    host.resume();
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 8_000);
    await bench.run(2_000);
    await expectOneMatch(host, laptop);
    expect(phone.store.getState().matchPause).toMatchObject({ by: 'guest' });
  });

  it('comes back on the page he plays on, and not on the idle one', async () => {
    const { host, phone, laptop } = await twoPages();
    const old = phone.connection;
    phone.loseNetwork();
    await bench.run(3_000);
    phone.findNetwork();
    await bench.run(2_500);
    bench.notices(old);
    await expectOneMatch(host, phone);
    expect(phone.store.getState().matchPause).toBeUndefined();
    expect(laptop.store.getState().matchPause).toMatchObject({ by: 'guest' });
  });

  it('keeps the page he chose when his paired device only connects again', async () => {
    const [host, laptop] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
    await bench.start();
    const device = await bench.open('guest', 'dev_bench');
    await bench.run(1_000);
    await expectOneMatch(host, device);
    laptop.resume();
    await bench.run(3_000);
    device.loseNetwork();
    await bench.run(1_000);
    device.findNetwork();
    await bench.run(1_000);
    await expectOneMatch(host, laptop);
    expect(laptop.store.getState().matchPause).toBeUndefined();
  });
});

describe('a player with one page whose network changes', () => {
  /* The room still holds his old connection, and heard it a moment ago. */
  it.each([0, 100, 300, 1_000])('plays on at once after %i ms, and sees no card', async (ms) => {
    const [host, guest] = (await enter('host', 'guest')) as [BenchPage, BenchPage];
    await bench.start();
    const cards = vi.fn();
    guest.store.subscribe(({ matchPause }) => matchPause && cards(matchPause));
    guest.loseNetwork();
    await bench.run(ms);
    guest.findNetwork();
    const from = host.tick;
    await bench.until('the match goes on', () => host.tick > from + 20 && guest.tick > from + 20, 1_200);
    await bench.run(3_000);
    await expectOneMatch(host, guest);
    expect(cards).not.toHaveBeenCalled();
  });
});

describe('a match that starts while a player is offline', () => {
  async function startWithout() {
    const [host, guest, third] = (await enter('host', 'guest', 'third')) as [BenchPage, BenchPage, BenchPage];
    const lost = guest.connection;
    guest.loseNetwork();
    bench.notices(lost);
    await bench.start(2_000);
    return { host, guest, third };
  }

  it('says who is missing, and goes on without him after a vote', async () => {
    const { host, third } = await startWithout();
    for (const page of [host, third])
      expect(page.store.getState()).toMatchObject({
        matchPause: { by: 'guest' },
        matchAway: { away: [{ userId: 'guest' }] },
      });
    await bench.run(10_000);
    const epoch = bench.room.state.epoch;
    for (const page of [host, third]) page.client.send({ t: 'match.away.vote', epoch, yes: true });
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
    await expectOneMatch(host, third);
    expect(seat('guest')).toMatchObject({ forfeited: true });
  });

  it.each([0, 8_000])('goes on with him when he is back %i ms later', async (ms) => {
    const { host, guest, third } = await startWithout();
    await bench.run(ms);
    guest.findNetwork();
    await bench.run(100);
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 5_000);
    await bench.run(1_000);
    await expectOneMatch(host, guest, third);
  });
});

describe('a page without network during the countdown', () => {
  async function countdown() {
    const pages = (await enter('host', 'guest', 'third')) as [BenchPage, BenchPage, BenchPage];
    await bench.start();
    pages[0].pause();
    await bench.run(2_000);
    pages[0].resume();
    await bench.run(500);
    return [...pages, pages[1].connection] as const;
  }

  it('stays at the common stop when somebody breaks the countdown off', async () => {
    const [host, guest, third, lost] = await countdown();
    const stop = guest.tick;
    guest.loseNetwork();
    await bench.run(500);
    third.hide();
    await bench.run(4_000);
    expect(guest.tick).toBe(stop);
    guest.findNetwork();
    await bench.run(1_000);
    bench.notices(lost);
    await bench.run(2_000);
    third.show();
    await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 8_000);
    expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
    await expectOneMatch(host, guest, third);
  });

  it('goes on with the others once it hears that they went on', async () => {
    const [host, guest, third] = await countdown();
    guest.loseNetwork();
    await bench.run(5_000);
    guest.findNetwork();
    await bench.run(1_000);
    await expectOneMatch(host, guest, third);
  });
});

it('keeps the seat of a phone that wakes up after the others have asked it for the match many times', async () => {
  const [host, guest, third, fourth] = (await enter('host', 'guest', 'third', 'fourth')) as [
    BenchPage,
    BenchPage,
    BenchPage,
    BenchPage,
  ];
  await bench.start(1_800);
  guest.hide();
  await bench.run(600);
  guest.sleep();
  const pages = [guest];
  for (const page of [host, third, fourth]) pages.push(await bench.reload(page));
  await bench.run(27_000);
  guest.wake();
  await bench.until('the match goes on', () => bench.room.state.matchPausedBy === '', 10_000);
  await bench.run(2_000);
  expect(seat('guest')).toMatchObject({ connected: true, forfeited: false });
  await expectOneMatch(...pages);
});
