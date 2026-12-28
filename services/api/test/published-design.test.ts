import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import type { ApiRole } from '../src/app/roles.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { MemoryBaseDocSource } from '../src/design/base-doc.js';
import { appendTransaction } from '../src/design/store.js';
import { startPublishedDesigns, storePublishedDesigns } from '../src/published-design/store.js';
import { recordFailedRelease } from '../src/releases/release-check-store.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

afterEach(() => vi.useRealTimers());

// #3723: prod answers a play with the live version's design, for exactly the people who get it from the studio today.
const people = {
  admin: { platformRole: 'admin', capability: 'creator' },
  creator: { platformRole: 'none', capability: 'creator' },
  member: { platformRole: 'none', capability: 'player' },
  guest: { platformRole: 'none', capability: 'player' },
  hidden: { platformRole: 'none', capability: 'player' },
} as const;
const accounts = Object.entries(people).map(([name, access]): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.test`,
  ...access,
}));

type Deps = ReturnType<typeof setup>['deps'];
const releaseOf = async (response: Response) => ((await response.json()) as { id: string }).id;
const route = (release?: string, build: string = ids.build, extra = '') =>
  `/api/v1/games/${ids.game}/builds/${build}/design${release ? `?release=${release}` : ''}${extra}`;

async function roleApp(deps: Deps, role: ApiRole) {
  // Prod starts from a copy of the database and has none of the studio's folders.
  const own = role === 'prod' ? { ...deps, config: { ...deps.config, gamesRoot: '/nonexistent' } } : deps;
  const app = createApp(own);
  await scanRoutes(app, { deps: own, role });
  return app;
}

/** Tune the draft after a publish: nothing of it may reach a player. */
function editDraft(deps: Deps, value: number, baseRev = 0) {
  appendTransaction(deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Tune gravity',
    baseBuildId: ids.build,
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value }],
    patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
    inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 9.8 }],
  });
}

async function publishedGame() {
  const { deps, source } = setup();
  deps.config.playTokenSecret = 'play-token-secret-of-at-least-32-bytes';
  installUsers(deps, accounts);
  for (const { userId, email } of [...accounts, { userId: ids.user, email: 'creator@example.test' }])
    deps.sqlite
      .prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)')
      .run(userId, userId, userId === 'u-creator' ? 'other-creator@example.test' : email);
  const share = deps.sqlite.prepare(
    "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, ?, ?, 'test', '2026-11-01T00:00:00.000Z')",
  );
  share.run(ids.game, 'guest@example.test', 'play');
  share.run(ids.game, 'hidden@example.test', 'hide');
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const folder = join(deps.config.gamesRoot, ids.game, ids.build);
  mkdirSync(join(folder, 'design'));
  writeFileSync(join(folder, 'design', 'design.json'), JSON.stringify(designDoc()));
  const studio = await roleApp(deps, 'studio');
  const published = await publish(studio);
  expect(published.status).toBe(201);
  const release = await releaseOf(published);
  await storePublishedDesigns(deps, source);
  return { deps, source, studio, release, prod: await roleApp(deps, 'prod') };
}

const visitors: Record<string, Record<string, string>> = {
  'signed out': {},
  'a member without access': asUser('u-member'),
  'another creator': asUser('u-creator'),
  'a member the game is shared with': asUser('u-guest'),
  'a member the game is hidden from': asUser('u-hidden'),
  'the owner': asUser(ids.user),
  'an admin': asUser('u-admin'),
};
const everyone = (status: number) => Object.fromEntries(Object.keys(visitors).map((name) => [name, status]));

describe('who may open the published design in prod', () => {
  it.each([
    {
      game: 'a private game',
      set: { visibility: 'private' as const },
      expected: { ...everyone(404), 'signed out': 401, 'a member the game is hidden from': 403 },
      allowed: ['a member the game is shared with', 'the owner', 'an admin'],
    },
    {
      game: 'a public game',
      set: { visibility: 'listed' as const, releaseState: 'released' as const },
      expected: { ...everyone(200), 'signed out': 401, 'a member the game is hidden from': 403 },
      allowed: [],
    },
    {
      game: 'a public game that is coming soon',
      set: { visibility: 'listed' as const, releaseState: 'coming_soon' as const },
      expected: { ...everyone(403), 'signed out': 401 },
      allowed: ['a member the game is shared with', 'the owner', 'an admin'],
    },
    {
      game: 'a public game taken off the list',
      set: { visibility: 'listed' as const, delistedAt: '2026-12-01T00:00:00.000Z' },
      expected: { ...everyone(404), 'signed out': 401, 'a member the game is hidden from': 403 },
      allowed: [],
    },
  ])('lets the same people open $game as the studio', async ({ set, expected, allowed }) => {
    const { deps, studio, prod, release } = await publishedGame();
    deps.db.update(schema.games).set(set).where(eq(schema.games.id, ids.game)).run();
    const ask = async (app: typeof prod) => {
      const answers: Record<string, number> = {};
      for (const [name, headers] of Object.entries(visitors))
        answers[name] = (await app.request(route(release), { headers })).status;
      return answers;
    };
    const answers = await ask(prod);
    expect(answers).toEqual({ ...expected, ...Object.fromEntries(allowed.map((name) => [name, 200])) });
    expect(answers).toEqual(await ask(studio));
    // The other request a game needs to start: a token for its files. Nobody who may not open the game gets one.
    const token = async (app: typeof prod, headers: Record<string, string>) =>
      (
        await app.request(`/api/v1/games/${ids.game}/play-token`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ buildId: ids.build }),
        })
      ).status;
    for (const [name, headers] of Object.entries(visitors)) {
      const status = await token(prod, headers);
      expect([name, status]).toEqual([name, await token(studio, headers)]);
      if (name !== 'the owner' && name !== 'an admin') expect([name, status]).toEqual([name, answers[name]]);
    }
  });
});

describe('the published design in prod', () => {
  it('answers what the studio answers, without the build folder', async () => {
    const { studio, prod, release } = await publishedGame();
    const headers = asUser(ids.user);
    const answer = await prod.request(route(release), { headers });
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    const body = (await answer.json()) as object;
    expect(body).toEqual({ rev: 0, buildId: ids.build, branchId: ids.main, doc: designDoc() });
    expect(await (await studio.request(route(release), { headers })).json()).toMatchObject(body);
  });

  it('never serves an unpublished design, not even to the owner or an admin', async () => {
    const { deps, source, studio, prod, release } = await publishedGame();
    insertBuild(deps, source, { id: ids.build2 });
    editDraft(deps, 3);
    await storePublishedDesigns(deps, source);
    for (const headers of [asUser(ids.user), asUser('u-admin')]) {
      for (const path of [
        route(),
        route('draft'),
        route(undefined, ids.build2),
        route(release, ids.build2),
        route(release, ids.build, '&snapshot=snapshot_1'),
        `/api/v1/games/${ids.game}/branches/main/design`,
        `/api/v1/games/${ids.game}/branches/main/transactions`,
      ])
        expect([path, (await prod.request(path, { headers })).status]).toEqual([path, 404]);
      expect(await (await prod.request(route(release), { headers })).json()).toMatchObject({
        rev: 0,
        doc: designDoc(),
      });
    }
    // The draft reaches players once it is published, and the version before it is gone.
    const next = await releaseOf(await publish(studio));
    expect((await prod.request(route(next), { headers: asUser(ids.user) })).status).toBe(404);
    expect((await prod.request(route(release), { headers: asUser(ids.user) })).status).toBe(404);
    expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'published_design_missing', releaseId: next }));
    await storePublishedDesigns(deps, source);
    expect(await (await prod.request(route(next), { headers: asUser(ids.user) })).json()).toMatchObject({
      rev: 1,
      doc: { globals: { 'world.gravity': 3 } },
    });
    expect((await prod.request(route(release), { headers: asUser('u-admin') })).status).toBe(404);
  });

  it('refuses a version that failed its check', async () => {
    const { deps, prod, release } = await publishedGame();
    recordFailedRelease(deps, release, ids.build, 'any');
    expect((await prod.request(route(release), { headers: asUser(ids.user) })).status).toBe(404);
  });
});

describe('storing the published design', () => {
  it('stores nothing for a game that was never published', async () => {
    const { deps, source } = setup();
    insertBuild(deps, source);
    editDraft(deps, 3);
    await storePublishedDesigns(deps, source);
    expect(deps.db.select().from(schema.publishedDesigns).all()).toEqual([]);
  });

  it('keeps the design of the version before when the new one cannot be read, and says so', async () => {
    const { deps, studio, release } = await publishedGame();
    editDraft(deps, 3);
    const next = await releaseOf(await publish(studio));
    await storePublishedDesigns(deps, new MemoryBaseDocSource());
    expect(deps.db.select().from(schema.publishedDesigns).get()?.releaseId).toBe(release);
    expect(deps.lines).toContainEqual(expect.objectContaining({ event: 'published_design_failed', releaseId: next }));
  });

  it('follows the live version while the studio runs, also when it goes back to an older one', async () => {
    const { deps, studio, release } = await publishedGame();
    const live = () => deps.db.select().from(schema.publishedDesigns).get();
    const designs = startPublishedDesigns(deps, 20);
    try {
      editDraft(deps, 3);
      const next = await releaseOf(await publish(studio));
      await vi.waitFor(() => expect(live()?.releaseId).toBe(next));
      expect(JSON.parse(live()!.designJson)).toMatchObject({ rev: 1, doc: { globals: { 'world.gravity': 3 } } });
      deps.db.update(schema.games).set({ publishedReleaseId: release }).where(eq(schema.games.id, ids.game)).run();
      await vi.waitFor(() => expect(live()?.releaseId).toBe(release));
      expect(JSON.parse(live()!.designJson)).toMatchObject({ rev: 0, doc: designDoc() });
    } finally {
      designs.stop();
    }
  });
});
