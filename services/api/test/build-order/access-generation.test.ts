import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { setAllowedRole } from '../../src/auth/allow-list.js';
import { giveGame } from '../../src/operator/give-game.js';
import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from '../helpers.js';

const user = (last: number, platformRole: TestUser['platformRole'], email: string): TestUser => ({
  kind: 'user',
  userId: `u_47990000-0000-4000-8000-00000000000${last}`,
  platformRole,
  capability: 'creator',
  email,
});
const owner = user(1, 'none', 'owner@example.test');
const admin = user(2, 'admin', 'admin@example.test');
const other = user(3, 'none', 'other@example.test');
const games = ['g_47990000-0000-4000-8000-000000000001', 'g_47990000-0000-4000-8000-000000000002'] as const;
const AT = '2026-12-29T00:00:00.000Z';

async function setup() {
  const deps = makeDeps();
  const users = [owner, admin, other];
  deps.registry.principalResolvers.push(async (c) => {
    c.set('sessionId', c.req.header('x-test-session'));
    return null;
  });
  installUsers(deps, users);
  seedAccounts(deps, users);
  for (const [index, id] of games.entries())
    deps.db
      .insert(schema.games)
      .values({
        id,
        ownerId: owner.userId,
        title: 'Game',
        slug: `forest-${index}`,
        githubOwner: 'owner',
        githubRepo: 'repo',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  const labels = ['game:forest-0'];
  const ticket = { ticket: '10', title: 'Road', labels, closedAt: null, updatedAt: AT, outcome: '', url: '' };
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: state === 'open' ? [ticket] : [] });
  deps.aiurClientForGame = async () =>
    ({
      buildOrderFeatures: async () => ['roads'],
      scopedBuildOrder: async () => ({ repository: 'owner/repo', tickets: [{ number: 10, feature: 'roads' }] }),
    }) as never;
  const { app } = await makeApp(deps);
  const read = async (who: TestUser, { session = 'first', game = games[0] as string, feature = '/roads' } = {}) => {
    const response = await app.request(`/api/v1/games/${game}/build-order${feature}`, {
      headers: { ...asUser(who.userId), ...(session && { 'x-test-session': session }) },
    });
    const body = (await response.json()) as { access_generation?: string };
    return { status: response.status, access: body.access_generation, body };
  };
  return { deps, read };
}

it('names one stretch of access the same in every answer, and apart for each reader, game and session', async () => {
  const { read } = await setup();
  const { access } = await read(owner);
  expect(access).toMatch(/^[\w-]{43}$/u);
  expect((await read(owner)).access).toBe(access);
  expect((await read(owner, { feature: '' })).access).toBe(access);
  const others = [
    await read(admin),
    await read(owner, { session: 'second' }),
    await read(owner, { game: games[1], feature: '' }),
  ].map((answer) => answer.access);
  expect(new Set([access, ...others]).size).toBe(4);
});

it('says nothing without a session, instead of a value that no new sign-in changes', async () => {
  const { read } = await setup();
  const answer = await read(owner, { session: '' });
  expect(answer.status).toBe(200);
  expect(answer.body).not.toHaveProperty('access_generation');
});

// The browser never sees the refusal in between, so the same value would let it compare with a plan from before.
it('is new when a role was taken away and given back between two reads', async () => {
  const { deps, read } = await setup();
  const before = await read(admin);
  setAllowedRole(deps.db, admin.email, 'player');
  const refused = await read(admin);
  expect([refused.status, refused.access]).toEqual([403, undefined]);
  setAllowedRole(deps.db, admin.email, 'admin');
  const after = await read(admin);
  expect(after.status).toBe(200);
  expect(after.access).not.toBe(before.access);
});

it('is new when the game was given to somebody else and back', async () => {
  const { deps, read } = await setup();
  const before = await read(owner);
  await giveGame(deps, games[0], other.userId);
  expect((await read(owner)).status).toBe(404);
  await giveGame(deps, games[0], owner.userId);
  const after = await read(owner);
  expect(after.status).toBe(200);
  expect(after.access).not.toBe(before.access);
});

it('is new when a studio copied a changed access row from prod', async () => {
  const { deps, read } = await setup();
  const row = { gameId: games[0], email: owner.email, access: 'edit' as const, updatedBy: 'prod', updatedAt: AT };
  deps.db.insert(schema.gameAccess).values(row).run();
  const before = await read(owner);
  deps.db
    .update(schema.gameAccess)
    .set({ updatedAt: '2026-12-29T01:00:00.000Z' })
    .where(eq(schema.gameAccess.email, owner.email))
    .run();
  expect((await read(owner)).access).not.toBe(before.access);
});

it('stays the same when only the plan or the game changes', async () => {
  const { deps, read } = await setup();
  const before = await read(owner);
  expect(before.access).toBeDefined();
  deps.db.update(schema.games).set({ title: 'New name' }).where(eq(schema.games.id, games[0])).run();
  expect((await read(owner)).access).toBe(before.access);
});

it('is new when a further owner was removed and added again (#5063)', async () => {
  const { deps, read } = await setup();
  const add = (addedAt: string) =>
    deps.db
      .insert(schema.gameOwners)
      .values({ gameId: games[0], userId: other.userId, addedBy: owner.userId, addedAt })
      .run();
  add(AT);
  const before = await read(other);
  expect(before.status).toBe(200);
  // As a studio copies it from prod: rows only.
  deps.db.delete(schema.gameOwners).run();
  add('2026-12-29T01:00:00.000Z');
  expect((await read(other)).access).not.toBe(before.access);
});
