import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, onTestFinished, vi } from 'vitest';

import { setAllowedRole } from '../src/auth/allow-list.js';
import { findGame } from '../src/games/games.js';
import { reviewRecipients } from '../src/games/review-admin.js';
import { getsTaskAnswer } from '../src/game-conversation/task-turns.js';
import { gameLogoMedia } from '../src/new-game/game-logos.js';
import { seededApp, X } from './admin-fixture.js';
import { asUser, INTERNAL_TOKEN, installUsers, seedAccounts, type TestUser } from './helpers.js';
import { offeredWorld } from './forks-offer-fixtures.js';
import { ids as release, publish } from './release-fixtures.js';
import { crash, ids, reportsApp } from './reports-helpers.js';

// A game can have more than one owner (#5063). A further owner has what the main owner has, and is no administrator.
const further = 'u_70000000-0000-4000-8000-000000000021';
const stranger = 'u_70000000-0000-4000-8000-000000000022';
const user = (userId: string, email: string): TestUser => ({
  kind: 'user',
  userId,
  displayName: email.split('@')[0]!,
  platformRole: 'none',
  capability: 'creator',
  email,
});
const makers = [user(further, 'further@example.test'), user(stranger, 'stranger@example.test')];
const game = ids.privateGame;
const owners = `/games/${game}/owners`;
const seat = `${owners}/${further}`;

type Call = [method: string, path: string, body?: unknown];
type App = Awaited<ReturnType<typeof reportsApp>>['app'];
const caller =
  (app: App) =>
  (as: string, ...[method, path, body]: Call) =>
    app.request(`/api/v1${path}`, {
      method,
      headers: { ...asUser(as), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

/** A delisted private game, which both makers are also told to stay out of. */
async function setup() {
  const env = await reportsApp();
  const { deps, app } = env;
  deps.config.instanceOwnerId = ids.admin;
  installUsers(deps, makers);
  seedAccounts(deps, makers);
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer: vi.fn().mockResolvedValue({ reply: 'Hello!' }) };
  deps.db
    .update(schema.games)
    .set({ delistedAt: '2027-01-01', publishedReleaseId: 'release-1' })
    .where(eq(schema.games.id, game))
    .run();
  const hidden = { gameId: game, access: 'hide', updatedBy: ids.owner, updatedAt: '2027-01-01' } as const;
  deps.db
    .insert(schema.gameAccess)
    .values(makers.map(({ email }) => ({ ...hidden, email })))
    .run();
  const call = caller(app);
  const add = async () => expect((await call(ids.owner, 'PUT', seat)).status).toBe(200);
  const remove = async () => expect((await call(ids.owner, 'DELETE', seat)).status).toBe(204);
  return { ...env, call, add, remove };
}

const answers = async (call: ReturnType<typeof caller>, as: string, requests: readonly Call[]) => {
  const seen: string[] = [];
  for (const request of requests) {
    const answer = await call(as, ...request);
    const text = await answer.text();
    const error = text.startsWith('{"error"') ? (JSON.parse(text) as { error: string }).error : '';
    seen.push(`${request[0]} ${request[1]} ${answer.status} ${error}`.trim());
  }
  return seen;
};

it('lets a further owner through every route of the game that lets the owner through, and after removal through none', async () => {
  const routes = new Set<string>();
  const first = await setup();
  for (const { method, path } of first.app.routes)
    if (method !== 'ALL' && /^\/api\/v1\/games\/:(gameId|id)(\/|$)/.test(path)) routes.add(`${method} ${path}`);
  const requests = [...routes]
    .filter((route) => !/^(PUT|DELETE) .*\/owners\//.test(route))
    .map((route): Call => {
      const [method, path] = route.split(' ') as [string, string];
      const url = path.replace('/api/v1', '').replace(/:(gameId|id)\b/, game);
      return [method, url.replace(/:\w+/g, 'x'), ...(method === 'GET' || method === 'DELETE' ? [] : [{}])] as Call;
    });
  // The same requests in the same order, each time in a studio of its own.
  const owner = await answers(first.call, ids.owner, requests);
  const added = await setup();
  await added.add();
  expect(await answers(added.call, further, requests)).toEqual(owner);
  const removed = await setup();
  await removed.add();
  await removed.remove();
  const after = await answers(removed.call, further, requests);
  expect(after).toEqual(await answers((await setup()).call, stranger, requests));
  // Every route that looks at the game before the request refuses the account now.
  const opened = after.filter((line, at) => line === owner[at] && / 20\d/.test(line));
  expect(opened).toEqual([]);
  expect(after.filter((line) => / 40[34] game_(hidden|not_found)$/.test(line)).length).toBeGreaterThan(120);
});

// The sweep above sends empty requests; these are complete ones.
const complete: readonly Call[] = [
  ['GET', `/games/${game}`],
  ['PATCH', `/games/${game}`, { title: 'Renamed' }],
  ['POST', `/games/${game}/play`],
  ['GET', `/games/${game}/access`],
  ['PUT', `/games/${game}/access/stranger%40example.test`, { access: 'play' }],
  ['GET', owners],
  ['POST', '/invites', { kind: 'play', email: 'friend@example.test', gameId: game }],
  ['POST', `/games/${game}/conversation/messages`, { requestId: 'r', message: 'Hi' }],
  ['GET', `/games/${game}/conversation/messages`],
  ['GET', `/games/${game}/build-order`],
  ['GET', `/games/${game}/review-rounds`],
  ['GET', `/reports?gameId=${game}`],
];

it('carries out what a further owner asks for, and refuses it once they are removed or no maker any more', async () => {
  const { deps, call, add, remove } = await setup();
  const statuses = async () => {
    const seen: number[] = [];
    for (const request of complete) seen.push((await call(further, ...request)).status);
    return seen;
  };
  const refused = (seen: number[]) => seen.every((status) => status === 403 || status === 404);
  // No list names a delisted game, its owner's included.
  const listed = async () => {
    deps.db.update(schema.games).set({ delistedAt: null }).run();
    const { games } = (await (await call(further, 'GET', '/games')).json()) as { games: { id: string }[] };
    deps.db.update(schema.games).set({ delistedAt: '2027-01-01' }).where(eq(schema.games.id, game)).run();
    return games.some(({ id }) => id === game);
  };
  expect(await statuses()).toSatisfy(refused);
  expect(await listed()).toBe(false);
  await add();
  expect(await statuses()).toSatisfy((seen: number[]) => seen.every((status) => status >= 200 && status < 300));
  expect(await listed()).toBe(true);
  expect(await (await call(further, 'GET', `/games/${game}`)).json()).toMatchObject({
    ownerId: ids.owner,
    owners: [{ userId: ids.owner }, { userId: further, name: 'further' }],
    canEdit: true,
    canManageAccess: true,
  });
  // The access list shows an owner's rights, not the row from before.
  const { users } = (await (await call(ids.owner, 'GET', `/games/${game}/access`)).json()) as {
    users: { email: string; access: string }[];
  };
  expect(users.find(({ email }) => email === 'further@example.test')?.access).toBe('play');

  setAllowedRole(deps.db, 'further@example.test', 'player');
  expect(await statuses()).toSatisfy(refused);
  expect(await listed()).toBe(false);
  expect(reviewRecipients(deps.db, { id: game, ownerId: ids.owner, test: false }, undefined)).toEqual([ids.owner]);
  setAllowedRole(deps.db, 'further@example.test', 'maker');
  expect(await statuses()).not.toContain(403);
  await remove();
  expect(await statuses()).toSatisfy(refused);
  expect(await listed()).toBe(false);
});

it('starts the repair of a bug that a further owner files at once, booked on them', async () => {
  const { deps, add, post } = await setup();
  deps.db.update(schema.games).set({ delistedAt: null, visibility: 'listed' }).where(eq(schema.games.id, game)).run();
  deps.db.delete(schema.gameAccess).run();
  const jobs = () => deps.db.select().from(schema.jobs).all();
  await post(crash(game), further);
  expect(jobs()).toEqual([]);
  await add();
  expect(await (await post(crash(game), further)).json()).toMatchObject({ route: 'game_repair' });
  expect(jobs().map(({ creatorId, gameId }) => [creatorId, gameId])).toEqual([[further, game]]);
  // The task's chat answers each owner.
  expect([ids.owner, further, stranger].map((as) => getsTaskAnswer(deps, as, jobs()[0]!.id))).toEqual([
    true,
    true,
    false,
  ]);
});

it('lets a further owner release, and decide on what a copy offers', async () => {
  const { deps, app, offer } = await offeredWorld();
  const { id } = (await (await offer()).json()) as { id: string };
  installUsers(deps, makers);
  seedAccounts(deps, makers);
  const call = caller(app);
  const releasing: Call = ['POST', `/games/${release.game}/publish`, { buildId: release.build }];
  const declining: Call = ['POST', `/games/${release.game}/offers/${id}/decline`];
  const both = async () => [(await call(further, ...releasing)).status, (await call(further, ...declining)).status];
  expect(await both()).toEqual([403, 403]);
  deps.db
    .insert(schema.gameOwners)
    .values({ gameId: release.game, userId: further, addedBy: release.user, addedAt: '2027-01-01' })
    .run();
  // The main owner gets the same answer for a version that is out already.
  const again = (await publish(app)).status;
  const [released, declined] = await both();
  expect([released, declined]).toEqual([again, 200]);
  expect(again).not.toBe(403);
});

it('lets only the main owner and administrators change who else owns a game', async () => {
  const { deps, call, add, remove } = await setup();
  const other = `${owners}/${stranger}`;
  await add();
  for (const as of [further, stranger, ids.player])
    for (const method of ['PUT', 'DELETE'])
      for (const path of [other, seat])
        expect([403, 404], `${as} ${method}`).toContain((await call(as, method, path)).status);
  expect((await (await call(further, 'GET', owners)).json()) as object).toMatchObject({
    ownerId: ids.owner,
    owners: [{ userId: ids.owner }, { userId: further }],
  });
  expect((await call(ids.admin, 'PUT', other)).status).toBe(200);
  // Twice is once.
  expect((await call(ids.admin, 'PUT', other)).status).toBe(200);
  const rows = () => deps.db.select().from(schema.gameOwners).where(eq(schema.gameOwners.gameId, game)).all();
  expect(rows().map(({ userId, addedBy }) => [userId, addedBy])).toEqual(
    expect.arrayContaining([
      [further, ids.owner],
      [stranger, ids.admin],
    ]),
  );
  expect((await call(ids.admin, 'DELETE', other)).status).toBe(204);
  await remove();
  expect(rows()).toEqual([]);
});

it('takes no change of owners from a main owner who is no maker any more', async () => {
  const { deps, call, add } = await setup();
  await add();
  setAllowedRole(deps.db, 'o@example.test', 'player');
  expect((await call(ids.owner, 'PUT', `${owners}/${stranger}`)).status).toBe(403);
  expect((await call(ids.owner, 'DELETE', seat)).status).toBe(403);
  expect(deps.db.select().from(schema.gameOwners).all()).toHaveLength(1);
});

it('shows whoever may change owners also the one who lost the rights with their role, and nobody else', async () => {
  const { deps, call, add } = await setup();
  await add();
  await call(ids.owner, 'PUT', `${owners}/${stranger}`);
  setAllowedRole(deps.db, 'further@example.test', 'player');
  const read = async (as: string, path: string) =>
    ((await (await call(as, 'GET', path)).json()) as { owners: { userId: string; inactive?: true }[] }).owners.map(
      ({ userId, inactive }) => [userId, inactive],
    );
  const active = [
    [ids.owner, undefined],
    [stranger, undefined],
  ];
  for (const as of [ids.owner, ids.admin]) expect(await read(as, owners), as).toEqual([...active, [further, true]]);
  const changed = (await (await call(ids.owner, 'PUT', `${owners}/${stranger}`)).json()) as { owners: object[] };
  expect(changed.owners).toHaveLength(3);
  expect(await read(stranger, owners)).toEqual(active);
  expect(await read(ids.owner, `/games/${game}`)).toEqual(active);
  deps.db.delete(schema.allowedUsers).where(eq(schema.allowedUsers.email, 'further@example.test')).run();
  expect(await read(ids.owner, owners)).toEqual([...active, [further, true]]);
  expect((await call(ids.owner, 'DELETE', seat)).status).toBe(204);
  expect(await read(ids.owner, owners)).toEqual(active);
});

it('lets a further owner choose a logo and a background of their own, or of the main owner', async () => {
  const { deps, call, add, remove } = await setup();
  await add();
  const title = 'Renamed';
  const request = (id: string, ownerId: string, kind: 'logo' | 'background') => ({
    ...{ id, ownerId, kind, title, status: 'ready' as const, createdAt: '2027-01-01T00:00:00.000Z' },
    generated: { hashes: [`sha256:${'a'.repeat(64)}` as const], source: 'test' },
  });
  const id = (last: number) => `00000000-0000-4000-8000-00000000000${last}`;
  deps.db
    .insert(schema.newGameLogoRequests)
    .values([
      request(id(1), further, 'logo'),
      request(id(2), further, 'background'),
      request(id(3), ids.owner, 'logo'),
      request(id(4), stranger, 'logo'),
    ])
    .run();
  const choose = (logo: object) => call(further, 'PATCH', `/games/${game}`, { title, logo });
  expect((await choose({ requestId: id(1), index: 0, background: id(2) })).status).toBe(200);
  const chosen = deps.db.select().from(schema.games).where(eq(schema.games.id, game)).get()!.newGameLogo;
  expect(chosen).toMatchObject({ requestId: id(1), index: 0, background: id(2) });
  /* The game keeps them when whoever made them stops being an owner. */
  const media = () => gameLogoMedia(deps, findGame(deps.db, game));
  const shown = { logoUrl: expect.any(String), backgroundUrl: expect.any(String) };
  expect(await media()).toMatchObject(shown);
  await remove();
  expect(await media()).toMatchObject(shown);
  await add();
  expect((await choose({ requestKey: id(1) })).status).toBe(200);
  expect(deps.db.select().from(schema.games).where(eq(schema.games.id, game)).get()!.newGameLogo).toEqual({
    requestId: id(1),
    index: null,
  });
  expect((await choose({ requestId: id(3), index: 0 })).status).toBe(200);
  expect((await choose({ requestId: id(4), index: 0 })).status).toBe(404);
});

it('reads who owns what once for a whole list of games', async () => {
  const { deps, call, add } = await setup();
  await add();
  const sample = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const more = Array.from({ length: 20 }, (_, index) => ({ ...sample, id: `g-${index}`, slug: `g-${index}` }));
  deps.db.insert(schema.games).values(more).run();
  const statement = Object.getPrototypeOf(deps.sqlite.prepare('SELECT 1')) as { all: () => unknown };
  const original = statement.all;
  let reads = 0;
  vi.spyOn(statement, 'all').mockImplementation(function (this: { source: string }, ...args: []) {
    if (this.source.includes('"game_owners"')) reads += 1;
    return original.apply(this, args);
  });
  onTestFinished(() => void vi.restoreAllMocks());
  const { games } = (await (await call(further, 'GET', '/games')).json()) as { games: object[] };
  expect(games.length).toBeGreaterThan(20);
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(6);
});

it('keeps the main owner, and takes only accounts that may own this game', async () => {
  const { deps, call } = await setup();
  const error = async (method: string, userId: string) => {
    const answer = await call(ids.owner, method, `${owners}/${userId}`);
    return answer.ok ? 'ok' : `${answer.status} ${((await answer.json()) as { error: string }).error}`;
  };
  expect(await error('DELETE', ids.owner)).toBe('409 owner_immutable');
  expect(await error('PUT', ids.owner)).toBe('409 owner_immutable');
  expect(await error('PUT', ids.player)).toBe('409 owner_not_maker');
  expect(await error('PUT', 'u-nobody')).toBe('409 owner_not_maker');
  deps.db
    .update(schema.allowedUsers)
    .set({ addedBy: 'qa-health' })
    .where(eq(schema.allowedUsers.email, 'further@example.test'))
    .run();
  expect(await error('PUT', further)).toBe('409 test_account');
  deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, game)).run();
  expect(await error('PUT', further)).toBe('ok');
});

it('tells every owner about a review, each once', async () => {
  const { deps, add, call } = await setup();
  await add();
  expect((await call(ids.owner, 'PUT', `${owners}/${ids.admin}`)).status).toBe(200);
  const told = reviewRecipients(deps.db, { id: game, ownerId: ids.owner, test: false }, ids.admin);
  expect([...told].sort()).toEqual([ids.owner, further, ids.admin].sort());
  expect(told).toHaveLength(3);
});

it('takes a removed owner out of the open rooms of a game they may not play without that', async () => {
  const { deps, add, remove } = await setup();
  deps.config.roomsInternalUrl = 'http://rooms.example.test';
  const room = { id: 'room-1', gameId: game, branchId: 'b', buildId: 'b', ownerId: ids.owner, createdAt: '2027-01-01' };
  deps.db.insert(schema.rooms).values(room).run();
  const relay = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', relay);
  onTestFinished(() => void vi.unstubAllGlobals());
  await add();
  await remove();
  expect(relay.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
    ['http://rooms.example.test/internal/rooms/room-1/invalidate-user', JSON.stringify({ userId: further })],
  ]);
  deps.db.delete(schema.gameAccess).run();
  deps.db.update(schema.games).set({ delistedAt: null, visibility: 'listed' }).run();
  await add();
  await remove();
  expect(relay).toHaveBeenCalledTimes(1);
});

it('ends the further-owner row of the account that a new registration names as the owner', async () => {
  const { app, deps } = await seededApp();
  const register = (ownerId: string) =>
    app.request('/internal/operator/games', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN },
      body: JSON.stringify({
        slug: 'fixture',
        title: 'Fixture',
        repo: { owner: 'example', name: 'games', path: 'games/fixture' },
        daemon: { port: 4011, checkoutPath: '/srv/games' },
        repoVisibility: 'private',
        ownerId,
      }),
    });
  expect((await register(X.owner.userId)).status).toBe(201);
  const { id } = deps.db.select().from(schema.games).where(eq(schema.games.slug, 'fixture')).get()!;
  const row = { gameId: id, userId: X.creator.userId, addedBy: 'test', addedAt: '2027-01-01' };
  deps.db.insert(schema.gameOwners).values(row).run();
  expect((await register(X.creator.userId)).status).toBe(200);
  expect(deps.db.select().from(schema.gameOwners).all()).toEqual([]);
});
