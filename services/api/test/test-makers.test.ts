import { schema } from '@ogm/db';
import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { fork } from './forks-fixtures.js';
import { forker, offeredWorld, viewer } from './forks-offer-fixtures.js';
import { asUser, installUsers, seedAccounts, type TestUser } from './helpers.js';
import { ids } from './release-fixtures.js';

// Two test makers work on each other's test games by the rules of every other game (#5222); real accounts never see one.
const makerB = forker;
const realMaker = viewer;
const account = (key: string, platformRole: TestUser['platformRole']): TestUser => ({
  kind: 'user',
  userId: `u_${key}`,
  displayName: key,
  email: `${key}@example.test`,
  platformRole,
  capability: 'creator',
});
const makerA = { ...account('maker_a', 'none'), userId: ids.user };
const realAdmin = account('real_admin', 'admin');
const testAdmin = account('test_admin', 'admin');

type World = Parameters<NonNullable<Parameters<typeof offeredWorld>[0]>>[0];

/** The original belongs to test maker A (`ids.user`), private, and B is a second test maker. */
async function twoTestMakers({ app, deps }: World) {
  const admins = [realAdmin, testAdmin];
  installUsers(deps, admins);
  seedAccounts(deps, [makerA, makerB, realMaker, ...admins]);
  const testers = [makerA, makerB, testAdmin].map(({ email }) => email);
  deps.db
    .update(schema.allowedUsers)
    .set({ addedBy: 'qa-health' })
    .where(inArray(schema.allowedUsers.email, testers))
    .run();
  deps.db.update(schema.games).set({ test: true, visibility: 'private' }).where(eq(schema.games.id, ids.game)).run();
  const request = (path: string, userId: string, init?: { method: string; body: object }) =>
    app.request(`/api/v1${path}`, {
      method: init?.method,
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: init && JSON.stringify(init.body),
    });
  const listed = async (path: string, userId: string) => {
    const response = await request(path, userId);
    expect(response.status, `${path} as ${userId}`).toBe(200);
    return ((await response.json()) as { games: { id: string }[] }).games.map((game) => game.id);
  };
  /** A sets B's access on the game, as on its Access page. */
  const give = async (access: 'play' | 'edit') => {
    const path = `/games/${ids.game}/access/${encodeURIComponent(makerB.email)}`;
    expect((await request(path, makerA.userId, { method: 'PUT', body: { access } })).status).toBe(200);
  };
  return { request, listed, give };
}

it('lets a second test maker find, copy and offer to a test game, and its maker take the offer', async () => {
  let found: string[] = [];
  const { deps, forkId, offer, offersOf, decide } = await offeredWorld(async (context) => {
    const { listed, give } = await twoTestMakers(context);
    found = await listed('/forkable-games', makerB.userId);
    // An offer needs sight of the original, as with every game.
    await give('play');
  });
  expect(found).toEqual([ids.game]);
  expect(deps.db.select().from(schema.games).where(eq(schema.games.id, forkId)).get()).toMatchObject({
    test: true,
    forkedFromGameId: ids.game,
  });
  const sent = await offer();
  expect(sent.status).toBe(201);
  const { id } = (await sent.json()) as { id: string };
  expect((await offersOf(makerA.userId)).map((waiting) => waiting.id)).toEqual([id]);
  expect((await decide(id, 'take')).status).toBe(201);
});

it('keeps test games from a real maker and out of every list of an administrator', async () => {
  await offeredWorld(async (context) => {
    const { request, listed } = await twoTestMakers(context);
    const { db } = context.deps;
    db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    for (const { userId } of [realMaker, realAdmin, testAdmin])
      for (const path of ['/games', '/forkable-games']) expect(await listed(path, userId), userId).toEqual([]);
    expect(await listed('/admin/games', realAdmin.userId)).toEqual([]);
    expect((await request(`/games/${ids.game}`, realMaker.userId)).status).toBe(404);
    expect((await fork(context.app, {}, realMaker.userId)).status).toBe(404);
  });
});

it("opens a private test game to another test maker only by the game's access list", async () => {
  await offeredWorld(async (context) => {
    const { request, listed, give } = await twoTestMakers(context);
    const opens = async () => [
      (await request(`/games/${ids.game}`, makerB.userId)).status,
      (await request(`/games/${ids.game}/play`, makerB.userId, { method: 'POST', body: {} })).status,
      (await request(`/jobs?gameId=${ids.game}`, makerB.userId)).status,
    ];
    expect(await opens()).toEqual([404, 403, 404]);
    expect(await listed('/games', makerB.userId)).toEqual([]);
    await give('play');
    expect(await opens()).toEqual([200, 200, 403]);
    expect(await listed('/games', makerB.userId)).toEqual([ids.game]);
    await give('edit');
    expect(await opens()).toEqual([200, 200, 200]);
  });
});

it('lists the test accounts on the Access page of a test game, for its test maker only', async () => {
  await offeredWorld(async (context) => {
    const { request } = await twoTestMakers(context);
    const testers = async (userId: string) => {
      const response = await request(`/games/${ids.game}/access`, userId);
      expect(response.status).toBe(200);
      const { users } = (await response.json()) as { users: { email: string }[] };
      return users.map(({ email }) => email).filter((email) => [makerB.email, testAdmin.email].includes(email));
    };
    expect((await testers(makerA.userId)).sort()).toEqual([makerB.email, testAdmin.email].sort());
    expect(await testers(realAdmin.userId)).toEqual([]);
    context.deps.db.update(schema.games).set({ test: false }).where(eq(schema.games.id, ids.game)).run();
    expect(await testers(makerA.userId)).toEqual([]);
  });
});
