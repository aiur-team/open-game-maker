import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { checkNextOriginal, startOriginalWatch } from '../src/external-games/watch.js';
import { createGameRow } from '../src/games/games.js';
import { getNotifyRuntime } from '../src/notify/routes.js';
import { listNotifications, replayNotifications } from '../src/notify/store.js';
import { importGame } from './external-game-fixture.js';
import { addFurtherOwner, asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (digit: number, admin: boolean, capability: 'creator' | 'player' = 'creator'): TestUser => ({
  kind: 'user',
  userId: `u_00000000-0000-4000-8000-00000000000${digit}`,
  displayName: `User ${digit}`,
  email: `user${digit}@example.com`,
  platformRole: admin ? 'admin' : 'none',
  capability,
});
/** `host` owns the instance, `maker` the games. */
const host = user(1, true);
const maker = user(2, false);
const admin = user(3, true);
const player = user(4, false, 'player');

const pin = 'b'.repeat(40);
const first = 'c'.repeat(40);
const second = 'e'.repeat(40);
const HOUR = 3_600_000;
const START = Date.parse('2027-01-02T08:00:00.000Z');

const news = (upstreamRevision = first, visibility = 'public') => ({
  status: 'available',
  visibility,
  currentRevision: pin,
  upstreamRevision,
  commits: 3,
  latest: 'Add a boss',
});

afterEach(() => vi.unstubAllGlobals());

async function studio() {
  const deps = makeDeps();
  installUsers(deps, [host, maker, admin, player]);
  const { app } = await makeApp(deps);
  deps.config.instanceOwnerId = host.userId;
  const answers = new Map<string, () => object | undefined>();
  const asked: { gameId: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const gameId = new URL(url).pathname.split('/')[3]!;
      asked.push({ gameId, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const answer = answers.has(gameId) ? answers.get(gameId)!() : { status: 'upToDate', visibility: 'public' };
      if (!answer) return new Response(null, { status: 503 });
      const withheld = asked.at(-1)!.body.publicOnly && (answer as { visibility?: string }).visibility === 'private';
      return Response.json(withheld ? { status: 'unreadable' } : answer);
    }),
  );
  const call = (game: { id: string }, path: string, user = maker, body?: object) =>
    app.request(`/api/v1/games/${game.id}/${path}`, {
      headers: { ...asUser(user.userId), 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
  return {
    ...{ deps, asked, call },
    says: (game: { id: string }, answer: object) => answers.set(game.id, () => answer),
    fails: (game: { id: string }) => answers.set(game.id, () => undefined),
    connect: (user: TestUser, login = 'Upstream') =>
      deps.db
        .insert(schema.githubConnections)
        .values({ userId: user.userId, login, installationId: '42', connectedAt: '2026-12-15T12:00:00.000Z' })
        .run(),
    handOver: (game: { id: string }, to: TestUser) =>
      deps.db.update(schema.games).set({ ownerId: to.userId }).where(eq(schema.games.id, game.id)).run(),
    look: (hours = 0) => checkNextOriginal(deps, START + hours * HOUR),
    told: (user = maker, unread = false) => listNotifications(deps.sqlite, user.userId, { unread }),
  };
}

it.each(['public', 'private'])('tells only the owner, once, what is new in a %s original', async (visibility) => {
  const { deps, asked, connect, look, says, told } = await studio();
  connect(maker);
  const game = importGame(deps, { ownerId: maker.userId, title: 'Lantern', upstream: 'upstream/hidden-name' });
  says(game, news(first, visibility));
  await look();
  expect(asked[0]!.body).toMatchObject({ upstream: 'upstream/hidden-name', daily: true });
  expect(told()).toEqual([
    expect.objectContaining({
      kind: 'upstream.update',
      title: 'Original updated: Lantern',
      body: '3 new commits, bbbbbbb → ccccccc. Latest: Add a boss',
      url: `/all/game/${game.id}/source`,
      data: { gameId: game.id, revision: first },
      readAt: null,
    }),
  ]);
  expect(JSON.stringify(told())).not.toContain('hidden-name');
  for (const other of [host, admin, player]) expect(told(other)).toEqual([]);

  await look(24);
  expect(asked).toHaveLength(2);
  expect(told()).toHaveLength(1);

  says(game, news(second, visibility));
  await look(48);
  expect(told()).toHaveLength(2);
  expect(told(maker, true).map(({ data }) => data!.revision)).toEqual([second]);

  says(game, { status: 'upToDate', visibility });
  await look(72);
  expect(told(maker, true)).toEqual([]);
});

it('tells a further owner what is new in a public original, never in a private one (#5063)', async () => {
  const { deps, connect, look, says, told } = await studio();
  connect(maker);
  const game = importGame(deps, { ownerId: maker.userId });
  const further = user(5, false);
  addFurtherOwner(deps, game.id, further);
  says(game, news(first, 'private'));
  await look();
  expect([told(maker).length, told(further).length]).toEqual([1, 0]);
  says(game, news(second));
  await look(24);
  expect(told(further).map(({ data }) => data!.revision)).toEqual([second]);
  says(game, { status: 'upToDate', visibility: 'public' });
  await look(48);
  expect([told(maker, true), told(further, true)]).toEqual([[], []]);
});

it('takes the games in turn, each once a day, and goes on after one that fails', async () => {
  const { deps, asked, look, fails, says, told } = await studio();
  const games = ['one', 'two', 'three'].map((slug) => importGame(deps, { ownerId: maker.userId, slug, title: slug }));
  fails(games[0]!);
  says(games[2]!, news());
  await expect(look()).rejects.toThrow();
  await look();
  await look();
  await look();
  expect(asked.map(({ gameId }) => gameId)).toEqual(games.map(({ id }) => id));
  expect(told().map(({ title }) => title)).toEqual(['Original updated: three']);

  await expect(look(2)).rejects.toThrow();
  await look(3);
  expect(asked).toHaveLength(4);
  for (let tick = 0; tick < 3; tick += 1) await look(23).catch(() => {});
  expect(new Set(asked.slice(4).map(({ gameId }) => gameId)).size).toBe(3);
});

it.each([
  { status: 'unknown' },
  { status: 'unreadable' },
  { ...news(), upstreamRevision: 'main' },
  { status: 'changed' },
])('never takes $status for an update', async (answer) => {
  const { deps, look, says, told } = await studio();
  says(importGame(deps, { ownerId: maker.userId }), answer);
  await look().catch(() => {});
  expect(told()).toEqual([]);
});

it('leaves out a game whose import record is damaged, and one that is delisted', async () => {
  const { deps, asked, look } = await studio();
  const games = ['one', 'two', 'three'].map((slug) => importGame(deps, { ownerId: maker.userId, slug }));
  deps.db
    .update(schema.gameImports)
    .set({ view: { gameId: games[0]!.id } })
    .where(eq(schema.gameImports.idempotencyKey, 'fixture-one'))
    .run();
  deps.db
    .update(schema.games)
    .set({ delistedAt: new Date(START).toISOString() })
    .where(eq(schema.games.id, games[1]!.id))
    .run();
  await look();
  await look();
  expect(asked.map(({ gameId }) => gameId)).toEqual([games[2]!.id]);
});

it('stays quiet about a revision put off on the screen, until the next one', async () => {
  const { deps, call, look, says, told } = await studio();
  const game = importGame(deps, { ownerId: maker.userId });
  says(game, news());
  const later = { upstreamRevision: first, answer: 'later' };
  expect((await call(game, 'upstream-update/answer', maker, later)).status).toBe(204);
  expect(await (await call(game, 'upstream-update')).json()).toMatchObject({ deferred: true });
  expect(await (await call(game, 'upstream-update', admin)).json()).not.toHaveProperty('deferred');
  await look();
  expect(told(maker, true)).toEqual([]);

  says(game, news(second));
  expect(await (await call(game, 'upstream-update')).json()).not.toHaveProperty('deferred');
  await look(24);
  const [notice] = told(maker, true);
  expect(notice!.data!.revision).toBe(second);

  const integrate = { upstreamRevision: second, answer: 'integrate' };
  expect((await call(game, 'upstream-update/answer', maker, integrate)).status).toBe(204);
  expect(told(maker, true)).toEqual([]);
  expect(await (await call(game, 'upstream-update')).json()).not.toHaveProperty('deferred');
});

it('takes an answer only from an editor, about an imported game', async () => {
  const { deps, call } = await studio();
  const game = importGame(deps, { ownerId: maker.userId });
  const later = { upstreamRevision: first, answer: 'later' };
  expect((await call(game, 'upstream-update/answer', player, later)).status).toBe(404);
  expect((await call(game, 'upstream-update/answer', maker, { ...later, upstreamRevision: 'main' })).status).toBe(400);
  const own = createGameRow(deps.db, { ownerId: maker.userId, title: 'Own', repoVisibility: 'private' });
  expect((await call(own, 'upstream-update/answer', maker, later)).status).toBe(404);
});

it('names an original that is not known to be public only to the owners of the game and the instance', async () => {
  const { deps, call, connect, says } = await studio();
  connect(maker);
  const game = importGame(deps, { ownerId: maker.userId, upstream: 'upstream/hidden-name' });
  const seen = async (user: typeof maker) =>
    JSON.stringify([
      await (await call(game, 'external-source', user)).json(),
      await (await call(game, 'upstream-update', user)).json(),
    ]);
  for (const answer of [news(first, 'private'), { ...news(), visibility: undefined }, { status: 'unreadable' }]) {
    says(game, answer);
    expect(await seen(admin)).not.toContain('hidden-name');
    expect(await seen(admin)).not.toContain('Add a boss');
    for (const owner of [maker, host]) expect(await seen(owner)).toContain('hidden-name');
  }
  says(game, news());
  expect(await seen(admin)).toContain('hidden-name');
});

it('reads a private original only for an owner who may see it themselves', async () => {
  const { deps, asked, call, connect, handOver, look } = await studio();
  const game = importGame(deps, { ownerId: maker.userId });
  const publicOnly = async (hours: number) => {
    await look(hours);
    expect(asked).toHaveLength(hours / 24 + 1);
    return asked.at(-1)!.body.publicOnly ?? false;
  };
  expect(await publicOnly(0)).toBe(true);
  connect(host);
  connect(admin);
  expect(await publicOnly(24)).toBe(true);
  connect(maker, 'somebody-else');
  expect(await publicOnly(48)).toBe(true);
  deps.db
    .update(schema.githubConnections)
    .set({ login: 'Upstream' })
    .where(eq(schema.githubConnections.userId, maker.userId))
    .run();
  expect(await publicOnly(72)).toBe(false);
  handOver(game, host);
  deps.db.delete(schema.githubConnections).run();
  expect(await publicOnly(96)).toBe(false);
  expect((await call(game, 'upstream-update', host)).status).toBe(200);
  expect(asked.at(-1)!.body).not.toHaveProperty('publicOnly');
});

it('keeps a private original of the instance owner from the maker who is given the game', async () => {
  const { deps, call, handOver, look, says, told } = await studio();
  const push = vi.spyOn(getNotifyRuntime(deps), 'deliverStored');
  const game = importGame(deps, { ownerId: host.userId, upstream: 'upstream/hidden-name' });
  says(game, news(first, 'private'));
  handOver(game, maker);
  await look();
  expect(push).not.toHaveBeenCalled();
  expect([told(), told(host)]).toEqual([[], []]);
  const source = await (await call(game, 'external-source')).json();
  const update = await (await call(game, 'upstream-update')).json();
  expect(source).not.toHaveProperty('upstream');
  expect(update).toEqual({ status: 'unreadable', ownerMustConnect: true });
  expect(JSON.stringify([source, update])).not.toMatch(/hidden-name|Add a boss/u);
});

it('takes a notice back from an account that gave the game away, and when the game is delisted', async () => {
  const { deps, call, handOver, look, says, told } = await studio();
  const game = importGame(deps, { ownerId: host.userId });
  says(game, news(first, 'private'));
  await look();
  const replayed = () => replayNotifications(deps.sqlite, host.userId, 'since:2020-01-01T00:00:00.000Z');
  const delist = (delistedAt: string | null) =>
    deps.db.update(schema.games).set({ delistedAt }).where(eq(schema.games.id, game.id)).run();
  const shown = () => [told(host).length, replayed().length];
  expect(shown()).toEqual([1, 1]);
  handOver(game, maker);
  expect(shown()).toEqual([0, 0]);
  handOver(game, host);
  delist('2027-01-02T09:00:00.000Z');
  expect(shown()).toEqual([0, 0]);
  delist(null);
  deps.db.delete(schema.games).where(eq(schema.games.id, game.id)).run();
  expect(shown()).toEqual([0, 0]);
  expect((await call(game, 'upstream-update/answer', host, { upstreamRevision: first, answer: 'later' })).status).toBe(
    404,
  );
});

it('ends the notice when the original was rewritten, but not on another unclear answer', async () => {
  const { deps, call, look, says, told } = await studio();
  const game = importGame(deps, { ownerId: maker.userId });
  says(game, news());
  await look();
  says(game, { status: 'unknown' });
  await look(24);
  expect(told(maker, true)).toHaveLength(1);
  says(game, { status: 'rewritten', visibility: 'public' });
  await look(48);
  expect(told(maker, true)).toEqual([]);
  expect(await (await call(game, 'upstream-update')).json()).toEqual({
    status: 'unknown',
    upstream: 'upstream/example',
  });
});

it('never starts more than three checks in any hour', async () => {
  const { deps, asked } = await studio();
  for (const slug of ['one', 'two', 'three', 'four', 'five']) importGame(deps, { ownerId: maker.userId, slug });
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  const watch = startOriginalWatch(deps);
  try {
    await watch.idle();
    for (let minute = 0; minute < 60; minute += 1) {
      vi.advanceTimersByTime(60_000);
      await watch.idle();
    }
    expect(asked).toHaveLength(3);
    vi.advanceTimersByTime(3 * 60_000);
    await watch.idle();
    expect(asked).toHaveLength(4);
  } finally {
    watch.stop();
    vi.useRealTimers();
  }
});
