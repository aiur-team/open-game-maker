import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ROOT_GAME_PATH } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { foldSha, fork, releaseId, world } from './forks-fixtures.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

const person = (userId: string, platformRole: TestUser['platformRole'] = 'none'): TestUser => ({
  ...{ kind: 'user', userId, displayName: userId, email: `${userId}@example.test` },
  ...{ platformRole, capability: 'creator' },
});
const lantern = { code: 'rights' as const, detail: 'not redistributable', path: 'assets/lantern.png' };
afterEach(() => vi.unstubAllGlobals());

/** A published game; `check` asks as the page does, and `answers` waits until the rights are read. */
async function published(game: Partial<typeof schema.games.$inferInsert> = {}) {
  const context = await world();
  installUsers(context.deps, [person('u_maker'), person('u_admin', 'admin')]);
  const change = { publishedReleaseId: releaseId, ...game };
  context.deps.db.update(schema.games).set(change).where(eq(schema.games.id, ids.game)).run();
  let at = new Date(now).getTime();
  context.runtime.now = () => new Date(at);
  const check = async (userId = 'u_maker') => {
    const response = await context.app.request(`/api/v1/games/${ids.game}/fork-check`, { headers: asUser(userId) });
    expect(response.status).toBe(200);
    return (await response.json()) as { state: string; refusal?: string | null; files?: string[] };
  };
  const answers = (userId?: string) =>
    vi.waitFor(async () => {
      const answer = await check(userId);
      expect(answer.state).not.toBe('checking');
      return answer;
    });
  return { ...context, check, answers, later: (ms: number) => void (at += ms) };
}

it('says before the press that a game uses assets that cannot be copied, and its owner sees which', async () => {
  const context = await published();
  const checkRights = vi.fn(async () => [lantern]);
  context.runtime.checkRights = checkRights;
  expect(await context.check()).toEqual({ state: 'checking' });
  expect(await context.answers()).toEqual({ state: 'ready', refusal: 'rights' });
  const told = { state: 'ready', refusal: 'rights', files: ['assets/lantern.png'] };
  expect(await context.check(ids.user)).toEqual(told);
  expect(await context.check('u_admin')).toEqual(told);
  expect(checkRights).toHaveBeenCalledTimes(1);
  /* The press is refused by itself, by the same question. */
  const press = async (userId: string) => {
    const response = await fork(context.app, { visibility: 'private' }, userId);
    expect(response.status).toBe(422);
    return response.json();
  };
  expect(await press('u_maker')).toEqual({ error: 'rights' });
  expect(await press(ids.user)).toEqual({ rights: [lantern] });
  expect(checkRights.mock.calls[1]).toEqual(checkRights.mock.calls[0]);
});

it('never waits for the check, and offers a copy only once it is through', async () => {
  const context = await published();
  let through = () => {};
  const checkRights = vi.fn(() => new Promise<[]>((resolve) => (through = () => resolve([]))));
  context.runtime.checkRights = checkRights;
  for (let asked = 0; asked < 3; asked += 1) expect(await context.check()).toEqual({ state: 'checking' });
  await vi.waitFor(() => expect(checkRights).toHaveBeenCalledTimes(1));
  through();
  expect(await context.answers()).toEqual({ state: 'ready', refusal: null });
  context.runtime.checkRights = async () => [];
  expect((await fork(context.app, { visibility: 'private' }, 'u_maker')).status).toBe(201);
});

it('asks again after a new release, changed grants and some time, without a restart', async () => {
  const context = await published();
  const assetsRoot = mkdtempSync(join(tmpdir(), 'fork-check-'));
  const grants = join(assetsRoot, 'provenance-grants', 'castle-game.json');
  mkdirSync(join(assetsRoot, 'provenance-grants'));
  writeFileSync(grants, '{}');
  Object.assign(context.deps.config, { assetsRoot, instanceAudience: 'private' });
  context.runtime.checkRights = async () => [lantern];
  expect(await context.answers()).toMatchObject({ refusal: 'rights' });

  context.runtime.checkRights = async () => [];
  expect(await context.answers()).toMatchObject({ refusal: 'rights' });
  utimesSync(grants, 1, 1);
  expect(await context.answers()).toMatchObject({ refusal: null });

  context.runtime.checkRights = async () => [lantern];
  const build = { artifactPath: join(context.deps.config.gamesRoot, 'newer') };
  context.deps.db.update(schema.builds).set(build).where(eq(schema.builds.id, ids.build)).run();
  expect(await context.answers()).toMatchObject({ refusal: 'rights' });

  context.runtime.checkRights = async () => [];
  context.later(11 * 60_000);
  /* The page goes on asking while an old answer is read anew. */
  expect(await context.check()).toEqual({ state: 'ready', refusal: 'rights', again: true });
  await vi.waitFor(async () => expect(await context.check()).toEqual({ state: 'ready', refusal: null }));
});

it('claims nothing when the check cannot run, and keeps an answer it had', async () => {
  const context = await published();
  context.runtime.checkRights = async () => Promise.reject(new Error('no gm here'));
  expect(await context.answers()).toEqual({ state: 'unavailable' });
  context.runtime.checkRights = async () => [lantern];
  context.later(61_000);
  expect(await context.check()).toEqual({ state: 'checking' });
  await vi.waitFor(async () => expect(await context.check()).toMatchObject({ refusal: 'rights' }));
  const broken = vi.fn(async () => Promise.reject(new Error('no gm here')));
  context.runtime.checkRights = broken;
  context.later(11 * 60_000);
  await context.check();
  await vi.waitFor(() => expect(broken).toHaveBeenCalled());
  expect(await context.check()).toMatchObject({ refusal: 'rights' });
});

it('says when the copy needs a repository that this studio cannot make, until it can', async () => {
  const context = await published({ githubPath: ROOT_GAME_PATH, copyTerms: { copies: 'allowed', reason: 'zlib' } });
  context.runtime.checkRights = async () => [];
  Object.assign(context.deps.config, { commitInternalUrl: 'http://commit.test', commitServiceToken: 't'.repeat(32) });
  let place: boolean | undefined = false;
  const asked = vi.fn<typeof fetch>(async () =>
    place === undefined ? new Response(null, { status: 503 }) : Response.json({ place }),
  );
  vi.stubGlobal('fetch', asked);
  expect(await context.check()).toEqual({ state: 'ready', refusal: 'no_own_repository' });
  const { owner } = context.deps.config.instanceRepo;
  expect(asked.mock.calls[0]![0]).toBe(`http://commit.test/internal/games/${ids.game}/copies/${owner}/${foldSha}`);
  place = undefined;
  context.later(20_000);
  expect(await context.check()).toEqual({ state: 'unavailable' });
  place = true;
  expect(await context.answers()).toEqual({ state: 'ready', refusal: null });
});

it('gives the other reasons at once, and answers for no game that Forks would not open', async () => {
  const context = await published({ forkable: false });
  expect(await context.check()).toEqual({ state: 'ready', refusal: 'not_forkable' });
  context.deps.db.update(schema.games).set({ delistedAt: now }).where(eq(schema.games.id, ids.game)).run();
  const answers = ['forks', 'fork-check'].map(async (page) => {
    const url = `/api/v1/games/${ids.game}/${page}`;
    return (await context.app.request(url, { headers: asUser('u_maker') })).status;
  });
  expect(await Promise.all(answers)).toEqual([404, 404]);
});
