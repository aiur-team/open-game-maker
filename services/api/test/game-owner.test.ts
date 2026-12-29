import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it, vi } from 'vitest';

import { PUBLISH_ACTOR } from '../src/app/internal-auth.js';
import { artifactEpoch } from '../src/artifacts/session-grants.js';
import { startGameListing } from '../src/promotions/listing.js';
import { asUser, INTERNAL_TOKEN, installUsers, seedAccounts, type TestUser } from './helpers.js';
import { TOKEN, world } from './promotions-world.js';
import { ids } from './release-fixtures.js';

const PROD = 'https://prod.example.test';
const account = (userId: string, more: Partial<TestUser> = {}): TestUser => ({
  kind: 'user',
  userId,
  displayName: userId,
  email: `${userId}@example.test`,
  platformRole: 'none',
  capability: 'creator',
  ...more,
});
const oldOwner = account(ids.user, { displayName: 'Creator', email: 'creator@example.test' });
const newOwner = account('u-new', { displayName: 'New Owner' });
const admin = account('u-admin', { platformRole: 'admin' });
const somePlayer = account('u-player', { capability: 'player', email: 'player@example.test' });

/** A studio and its production, both with the game's first version, and an owner route to call. */
async function connected(onProduction = true) {
  const w = await world();
  for (const deps of [w.studio, w.prod]) {
    installUsers(deps, [oldOwner, newOwner, admin, somePlayer]);
    seedAccounts(deps, [oldOwner, newOwner, admin, somePlayer]);
  }
  if (onProduction) expect((await w.promote(w.v1)).status).toBe(201);
  Object.assign(w.studio.config, { identitySource: 'prod', prodApiUrl: PROD, promotionToken: TOKEN });
  const real = globalThis.fetch;
  const net = { down: false, before: () => {} };
  vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.origin !== PROD) return real(input, init);
    if (net.down) throw new TypeError('fetch failed');
    net.before();
    return w.app.request(url.pathname + url.search, init);
  });
  const give = async (ownerId: string) => {
    const answer = await w.studioApp.request('/internal/operator/games/castle-game/owner', {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ ownerId }),
    });
    return { status: answer.status, body: (await answer.json()) as Record<string, unknown> };
  };
  const rowOf = (deps: typeof w.studio) =>
    deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const owners = () => [rowOf(w.studio).ownerId, rowOf(w.prod).ownerId];
  return { ...w, net, give, rowOf, owners };
}
let w: Awaited<ReturnType<typeof connected>>;
beforeEach(async () => {
  w = await connected();
});

const others = (row: typeof schema.games.$inferSelect) => ({ ...row, ownerId: null });

it('changes only the owner, here and for players, and says who had it', async () => {
  const before = [w.rowOf(w.studio), w.rowOf(w.prod)].map(others);
  const history = await w.history();
  const epoch = artifactEpoch(w.studio.db, 'game', ids.game);
  w.prod.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: 'player@example.test', access: 'play', updatedBy: 'x', updatedAt: 'x' })
    .run();
  const access = w.prod.db.select().from(schema.gameAccess).all();

  expect(await w.give('u-new')).toEqual({
    status: 200,
    body: {
      gameId: ids.game,
      ownerId: 'u-new',
      previousOwnerId: ids.user,
      changed: true,
      production: 'has_it',
    },
  });
  expect(w.owners()).toEqual(['u-new', 'u-new']);
  expect([w.rowOf(w.studio), w.rowOf(w.prod)].map(others)).toEqual(before);
  expect(await w.history()).toEqual(history);
  expect(w.prod.db.select().from(schema.gameAccess).all()).toEqual(access);
  expect(artifactEpoch(w.studio.db, 'game', ids.game)).not.toBe(epoch);
  // Someone who plays keeps the pass for the same version.
  expect(await w.open(w.v1)).toMatchObject({ design: 200, pass: 200 });

  const seenBy = async (userId: string) => {
    const answer = await w.app.request(`/api/v1/games/${ids.game}`, { headers: asUser(userId) });
    return (await answer.json()) as Record<string, unknown>;
  };
  expect(await seenBy('u-new')).toMatchObject({ ownerId: 'u-new', creatorName: 'New Owner', canManageAccess: true });
  expect(await seenBy('u-admin')).toMatchObject({ ownerId: 'u-new', canManageAccess: true });
  expect(await seenBy(ids.user)).not.toMatchObject({ canManageAccess: true });

  const again = artifactEpoch(w.studio.db, 'game', ids.game);
  expect((await w.give('u-new')).body).toMatchObject({ changed: false, production: 'has_it' });
  expect(artifactEpoch(w.studio.db, 'game', ids.game)).toBe(again);
  expect((await w.give(ids.user)).body).toMatchObject({ changed: true, previousOwnerId: 'u-new' });
  expect(w.owners()).toEqual([ids.user, ids.user]);
});

it('refuses an account that may not own a game, on either side, and then changes nothing', async () => {
  for (const id of ['u-player', 'u-nobody'])
    expect(await w.give(id)).toEqual({ status: 409, body: { error: 'owner_not_maker' } });
  w.prod.sqlite.exec("UPDATE allowed_users SET role = 'player' WHERE email = 'u-new@example.test'");
  const refused = await w.give('u-new');
  expect(refused).toMatchObject({ status: 409, body: { error: 'production_refused' } });
  expect(refused.body.message).toContain('owner_not_maker');
  expect(w.owners()).toEqual([ids.user, ids.user]);
});

it('refuses while a publish or a release is open, also one that starts meanwhile', async () => {
  const publishing = () =>
    w.studio.db
      .insert(schema.jobs)
      .values({
        id: 'j-publish',
        gameId: ids.game,
        creatorId: PUBLISH_ACTOR,
        state: 'running',
        branchId: ids.main,
        kind: 'feature',
        complexity: 1,
        start: 'now',
        slot: 'edit',
        plan: '{}',
        reservation: '{}',
        hardCapMicroUsd: 0,
        createdAt: 'x',
        updatedAt: 'x',
      })
      .run();
  w.net.before = () => {
    w.net.before = () => {};
    publishing();
  };
  expect(await w.give('u-new')).toEqual({ status: 409, body: { error: 'publish_binding_in_use' } });
  expect(w.rowOf(w.studio).ownerId).toBe(ids.user);
  // The list of games takes production back to what the studio has.
  startGameListing(w.studio).stop();
  await vi.waitFor(() => expect(w.owners()).toEqual([ids.user, ids.user]));

  expect(await w.give('u-new')).toEqual({ status: 409, body: { error: 'publish_binding_in_use' } });
  expect(w.owners()).toEqual([ids.user, ids.user]);
});

it('changes nothing when production does not answer, and says when it lacks the game or there is none', async () => {
  w.net.down = true;
  expect(await w.give('u-new')).toMatchObject({ status: 502, body: { error: 'production_unreachable' } });
  expect(w.owners()).toEqual([ids.user, ids.user]);
  w.net.down = false;

  delete w.studio.config.prodApiUrl;
  expect((await w.give('u-new')).body).toMatchObject({ changed: true, production: 'none' });

  w = await connected(false);
  expect((await w.give('u-new')).body).toMatchObject({ changed: true, production: 'no_game' });
});

it('keeps the new owner on production when it goes back to a version from before', async () => {
  await w.promote(w.v2);
  await w.give('u-new');
  expect((await w.send(w.v1, undefined)).status).toBe(201);
  expect(w.rowOf(w.prod).ownerId).toBe('u-new');
});

it('still agrees with production after the studio copied its accounts', async () => {
  await w.give('u-new');
  const pull = await w.studioApp.request('/internal/sync/identities/pull', {
    method: 'POST',
    headers: { 'x-ogm-internal': INTERNAL_TOKEN },
  });
  expect(await pull.json()).toMatchObject({ changed: true });
  expect(w.owners()).toEqual(['u-new', 'u-new']);
});

it('takes the change only with the promotion token', async () => {
  const put = (token: string) =>
    w.app.request('/internal/promotions/owner', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, ownerId: 'u-new' }),
    });
  expect((await put(INTERNAL_TOKEN)).status).toBe(401);
  expect(w.rowOf(w.prod).ownerId).toBe(ids.user);
  expect((await put(TOKEN)).status).toBe(200);
  const stranger = await w.studioApp.request('/internal/operator/games/castle-game/owner', {
    method: 'POST',
    headers: { ...asUser('u-admin'), 'content-type': 'application/json' },
    body: JSON.stringify({ ownerId: 'u-new' }),
  });
  expect(stranger.status).toBe(401);
});
