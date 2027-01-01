import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { hashOf } from '../src/invites/tokens.js';
import { createRoomInvitation } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (name: string, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.com`,
  displayName: name,
  platformRole: 'none',
  capability,
});
const host = user('host', 'creator');
const friend = user('friend', 'player');
const guest = user('guest', 'player');
const home = '198.51.100.8';
const elsewhere = '203.0.113.9';

afterEach(() => vi.useRealTimers());

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [host, friend, guest]);
  const createdAt = new Date().toISOString();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      ownerId: host.userId,
      title: 'Castle Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt,
    })
    .run();
  deps.db
    .insert(schema.gameEarlyAccess)
    .values([friend, guest].map(({ userId }) => ({ gameId: 'g-1', userId })))
    .run();
  deps.db
    .insert(schema.rooms)
    .values({ id: 'room-1', gameId: 'g-1', branchId: 'b-1', buildId: 'v-1', ownerId: host.userId, createdAt })
    .run();
  const { code } = await createRoomInvitation(deps, host, 'room-1', {});
  // The long link of a room that was shared before the short codes.
  const link = 'the-long-token-of-it';
  deps.db
    .update(schema.invitations)
    .set({ tokenHash: hashOf(link) })
    .run();
  const { app } = await makeApp(deps);
  const answer = (reference: string, address = home, who = friend) =>
    app.request(`/api/v1/join/${reference}`, {
      // Its own id: a random one in the log can hold the digits of a code by chance.
      headers: { ...asUser(who.userId), 'x-forwarded-for': address, 'x-request-id': 'join' },
    });
  const join = async (...request: Parameters<typeof answer>) => (await answer(...request)).status;
  return { deps, answer, join, link, code: code!, wrong: '00bb00' };
}

const times = async (count: number, run: (index: number) => Promise<number>): Promise<number[]> => {
  const answers: number[] = [];
  for (let index = 0; index < count; index += 1) answers.push(await run(index));
  return answers;
};
const only = (...answers: number[]) => new Set(answers);

// #3914: friends who play in one home share an address, so nothing but a wrong code may count there.
it('lets 200 right joins from one address in, and still refuses the eleventh wrong code beside them', async () => {
  const { join, link, code, wrong } = await setup();
  const guesses: number[] = [];
  const right = await times(200, async (index) => {
    if (index % 20 === 0 && guesses.length < 9) guesses.push(await join(wrong));
    return join(index % 2 ? link : code);
  });
  expect(new Set(right)).toEqual(only(200));
  expect(guesses).toEqual(Array.from({ length: 9 }, () => 410));

  // Another account at the same address: its own first guess is the tenth there, its second the eleventh.
  expect(await join(wrong, home, guest)).toBe(410);
  expect(await join(wrong, home, guest)).toBe(429);
  expect(await join(wrong, elsewhere, guest)).toBe(410);
});

it('refuses even the right code after ten wrong ones from an address, and still opens a link there', async () => {
  const { join, link, code, wrong } = await setup();
  expect(new Set(await times(10, () => join(wrong)))).toEqual(only(410));
  // Otherwise a guesser could go on and would learn which code is right.
  expect(await join(code, home, guest)).toBe(429);
  expect(await join(link, home, guest)).toBe(200);
  expect(await join(code, elsewhere, guest)).toBe(200);
});

// #3958: the page names this time, so a code has to work from then on, and not before.
it('says from when a code works again, by the later one of the address and the account', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T09:00:00.000Z') });
  const { answer, join, code, wrong } = await setup();
  await times(10, () => join(wrong, home, guest));
  vi.setSystemTime(new Date('2026-12-23T09:20:00.000Z'));
  await times(10, () => join(wrong, elsewhere));

  const refused = async (address: string, who: TestUser) => (await answer(code, address, who)).json();
  const until = (resetsAt: string) => ({ error: 'rate_limited', details: { resetsAt } });
  expect(await refused(home, guest)).toEqual(until('2026-12-23T10:00:00.000Z'));
  expect(await refused(home, friend)).toEqual(until('2026-12-23T10:20:00.000Z'));

  vi.setSystemTime(new Date('2026-12-23T10:19:59.999Z'));
  expect(await join(code)).toBe(429);
  vi.setSystemTime(new Date('2026-12-23T10:20:00.000Z'));
  expect(await join(code)).toBe(200);
});

it('refuses the eleventh wrong code of an account, wherever it comes from, and counts no right one', async () => {
  const { join, code, wrong } = await setup();
  const address = (index: number) => `198.51.100.${index}`;
  expect(new Set(await times(20, (index) => join(code, address(index))))).toEqual(only(200));
  expect(new Set(await times(10, (index) => join(wrong, address(index))))).toEqual(only(410));
  expect(await join(wrong, elsewhere)).toBe(429);
  expect(await join(wrong, elsewhere, guest)).toBe(410);
});

it('lets no burst of guesses past the limit, and lets a whole party in at the same moment', async () => {
  const { join, code, wrong } = await setup();
  const atOnce = (reference: string) => Promise.all(Array.from({ length: 30 }, () => join(reference)));
  expect(new Set(await atOnce(code))).toEqual(only(200));
  const guesses = await atOnce(wrong);
  expect(guesses.filter((status) => status === 410)).toHaveLength(10);
  expect(guesses.filter((status) => status === 429)).toHaveLength(20);
});

it('counts neither a dead link nor a right code that is refused for another reason', async () => {
  const { join, code } = await setup();
  expect(new Set(await times(11, (index) => join(`dead-link-${index}`)))).toEqual(only(410));
  const otherVersion = `${code}?gameId=g-1&branchId=b-1&buildId=v-0`;
  expect(new Set(await times(11, () => join(otherVersion)))).toEqual(only(409));
  expect(await join(code)).toBe(200);
});

it('counts the code of a link that is over', async () => {
  const { deps, join, code } = await setup();
  deps.db
    .update(schema.invitations)
    .set({ expiresAt: new Date(0).toISOString() })
    .run();
  expect(new Set(await times(10, () => join(code)))).toEqual(only(410));
  expect(await join(code)).toBe(429);
});

it('counts a wrong code however it is typed, and never logs one', async () => {
  const { deps, join, code } = await setup();
  const logged: unknown[] = [];
  deps.log = (entry) => void logged.push(entry);
  const typed = ['00bb00', '00BB00', 'oobboo', '00b-b00', '0000', '00%20bb%2000'];
  expect(await Promise.all(typed.map((reference) => join(reference)))).toEqual(typed.map(() => 410));
  expect(new Set(await times(4, () => join('00BB00')))).toEqual(only(410));
  expect(await join(code)).toBe(429);
  expect(await join(code, elsewhere, guest)).toBe(200);
  expect(JSON.stringify(logged)).toContain('/api/v1/join/:token');
  for (const secret of [code, ...typed]) expect(JSON.stringify(logged)).not.toContain(secret);
});
