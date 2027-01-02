import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createInvitationAccepter, createWriteAccessReader } from '../../src/review-rounds/github.js';
import { seededApp, X } from '../admin-fixture.js';
import { asUser, installUsers } from '../helpers.js';

const found = {
  ...{ repository: 'Someone/Lantern-game', description: 'Light', stars: 4, fork: false, archived: false },
  ...{ license: 'MIT', defaultBranch: 'main', tooLarge: false },
};
const json = (body: unknown, status = 200) => Response.json(body, { status });
const copied = () => json({ ok: true, sha: 'a'.repeat(40), repository: { owner: 'instance', name: 'lantern-game' } });
const refusal = (detail: string, more = {}) =>
  json({ ok: false, verdict: { allowed: false, reasons: [{ code: 'denylist', detail }] }, ...more });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The app over a fake commit service, and a fake GitHub that the agent account asks. */
async function world() {
  const answers = {
    search: () => json({ repositories: [found] }),
    commit: copied as () => Response | Promise<Response>,
  };
  const asked: { path: string; body: Record<string, unknown> }[] = [];
  const agent = { canPush: false, invited: ['instance/other', 'Instance/Lantern-Game'], accepted: [] as string[] };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { hostname, pathname } = new URL(input);
    if (hostname === 'api.github.com') {
      expect(new Headers(init.headers).get('authorization')).toBe('token bot-token');
      if (pathname === '/user/repository_invitations')
        return json(agent.invited.map((full_name, id) => ({ id, repository: { full_name } })));
      if (init.method === 'PATCH') {
        agent.accepted.push(agent.invited[Number(pathname.split('/').at(-1))]!);
        agent.canPush = true;
        return new Response(null, { status: 204 });
      }
      return agent.canPush ? json({ permissions: { push: true } }) : json({}, 404);
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    asked.push({ path: pathname, body });
    return pathname === '/internal/public-repositories' ? answers.search() : answers.commit();
  });
  // The commit service's client keeps the `fetch` of its start.
  const world = await seededApp();
  const { registry } = world.deps;
  registry.creationRetryDelaysMs = [];
  registry.botCanWrite = createWriteAccessReader('bot-token');
  registry.acceptBotInvitation = createInvitationAccepter('bot-token');
  const search = (q: string, actor = X.creator) =>
    world.call(actor, 'GET', `/games/import/search?q=${encodeURIComponent(q)}`);
  const start = (body: object = { repository: 'someone/lantern-game' }, actor = X.creator) =>
    world.call(actor, 'POST', '/games/import/repository', body);
  const commits = () => asked.filter(({ path }) => path === '/internal/commit').map(({ body }) => body);
  const games = () => world.deps.db.select().from(schema.games).where(eq(schema.games.title, 'Lantern Game')).all();
  return { ...world, answers, asked, agent, search, start, commits, games };
}

/** Every reason for which whoever runs the studio was called. */
function operatorCalls(deps: Awaited<ReturnType<typeof seededApp>>['deps']) {
  const called: unknown[] = [];
  vi.spyOn(deps, 'log').mockImplementation((entry) => {
    if (entry.event === 'game-create-needs-operator') called.push(entry.reason);
  });
  return called;
}

describe('searching GitHub for a game to import', () => {
  it('passes words on for the instance, and a name or a link as that one repository', async () => {
    const { search, asked } = await world();
    const response = await search(' lantern game ');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ repositories: [found] });
    await search('Someone/Lantern-Game');
    await search('https://github.com/Someone/Lantern-Game/tree/main/src?tab=readme');
    const repository = 'someone/lantern-game';
    expect(asked.map(({ body }) => body)).toEqual([
      { owner: 'instance', text: 'lantern game' },
      { owner: 'instance', repository },
      { owner: 'instance', repository },
    ]);
  });

  it('is for people who may import, and not for players', async () => {
    const { search, start, asked, app } = await world();
    expect((await search('lantern', X.player)).status).toBe(403);
    expect((await start(undefined, X.player)).status).toBe(403);
    expect((await app.request('/api/v1/admin/games/import/search?q=lantern')).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it.each([
    ['l a', 'repository_query_short', 'Type at least 3 letters.'],
    ['https://example.com/someone/game', 'repository_link_invalid', 'This link is not a GitHub repository.'],
    ['github.com/someone', 'repository_link_invalid', 'This link is not a GitHub repository.'],
  ])('does not ask GitHub about %s', async (typed, error, message) => {
    const { search, asked } = await world();
    const response = await search(typed);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error, message });
    expect(asked).toEqual([]);
  });

  it('says whether to wait or whether GitHub is away, and limits each person', async () => {
    const { search, answers } = await world();
    answers.search = () => json({ error: 'github_busy', retryAfterSec: 12 }, 429);
    const busy = await search('lantern');
    expect(busy.status).toBe(429);
    expect(await busy.json()).toMatchObject({ error: 'github_busy', details: { retryAfterSec: 12 } });
    answers.search = () => json({ error: 'github_unavailable' }, 503);
    const away = await search('lantern');
    expect(away.status).toBe(503);
    expect(await away.json()).toMatchObject({ error: 'github_unavailable' });
    answers.search = () => json({ repositories: [] });
    for (let at = 0; at < 18; at += 1) expect((await search('lantern')).status).toBe(200);
    expect((await search('lantern')).status).toBe(429);
    expect((await search('lantern', X.admin)).status).toBe(200);
  });
});

describe('importing a game by its repository alone', () => {
  it('makes a private game with a repository of its own, and the agent account takes its invitation', async () => {
    const { start, commits, agent, deps } = await world();
    const response = await start();
    expect(response.status).toBe(201);
    const game = (await response.json()) as { id: string };
    expect(game).toMatchObject({
      ...{ title: 'Lantern Game', slug: 'lantern-game', visibility: 'private', repoVisibility: 'private' },
      ...{ ownerId: X.creator.userId, creationStatus: 'ready', importedFrom: 'someone/lantern-game' },
      ...{ repo: { owner: 'instance', name: 'lantern-game' }, agentAccess: 'ok' },
    });
    expect(commits()).toEqual([
      {
        ...{ kind: 'create_game', gameId: game.id, slug: 'lantern-game', visibility: 'private' },
        ...{ templateRef: 'game-2d@1', ownRepository: true, importFrom: 'someone/lantern-game' },
      },
    ]);
    expect(agent.accepted).toEqual(['Instance/Lantern-Game']);
    const row = deps.db.select().from(schema.games).where(eq(schema.games.id, game.id)).get();
    expect(row).toMatchObject({ githubPath: '', githubOwner: 'instance', githubRepo: 'lantern-game' });
    // The fleet picks port and checkout at the first job, and the template's starter is not this game.
    expect(deps.db.select().from(schema.gameDaemons).all()).toEqual([]);
    expect(deps.db.select().from(schema.builds).where(eq(schema.builds.gameId, game.id)).all()).toEqual([]);
  });

  it('takes a title and an owner, and refuses an owner who only plays', async () => {
    const { start, asked } = await world();
    const repository = 'https://github.com/someone/lantern-game';
    expect((await start({ repository, ownerId: X.player.userId }, X.admin)).status).toBe(404);
    expect((await start({ repository: 'lantern' })).status).toBe(400);
    expect(asked).toEqual([]);
    const response = await start({ repository, ownerId: X.creator.userId, title: 'Lights' }, X.admin);
    expect(await response.json()).toMatchObject({ title: 'Lights', ownerId: X.creator.userId });
  });

  it('lets a maker import only for themselves, so nobody reaches the import of another maker', async () => {
    const { start, asked, deps } = await world();
    const other = { ...X.creator, userId: 'u-maker2', displayName: 'u-maker2', email: 'u-maker2@example.com' };
    installUsers(deps, [other]);
    expect((await start()).status).toBe(201);
    const before = asked.length;
    const repository = 'someone/lantern-game';
    const refused = await start({ repository, ownerId: X.creator.userId }, other);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({
      error: 'import_owner_forbidden',
      message: 'Only an admin can import a game for someone else.',
    });
    // The same answer whether that account exists or not.
    expect((await start({ repository, ownerId: 'u-nobody' }, other)).status).toBe(403);
    expect(asked).toHaveLength(before);
    expect((await start({ repository, ownerId: X.creator.userId })).status).toBe(200);
    expect((await start({ repository, ownerId: X.creator.userId }, X.admin)).status).toBe(200);
  });

  it('gives the same game to the same person, and another to someone else', async () => {
    const { start, games, commits } = await world();
    const pair = await Promise.all([start(), start()]);
    const ids = await Promise.all(pair.map(async (response) => ((await response.json()) as { id: string }).id));
    expect(ids[0]).toBe(ids[1]);
    const again = await start();
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: ids[0], agentAccess: 'ok' });
    expect(games()).toHaveLength(1);
    const before = commits().length;
    expect((await start(undefined, X.admin)).status).toBe(201);
    expect(games()).toHaveLength(2);
    expect(commits()).toHaveLength(before + 1);
  });
});

describe('an import that cannot be made', () => {
  it('says why the studio refused, and finishes the same game later, also from its own page', async () => {
    const { start, answers, games, commits, app, agent } = await world();
    const reason = 'This studio can’t make a repository for the game yet.';
    answers.commit = () => refusal(reason);
    const refused = await start();
    expect(refused.status).toBe(502);
    expect(await refused.json()).toMatchObject({ error: 'repo_provisioning_failed', message: reason });
    const [game] = games();
    answers.commit = copied;
    const resumed = await app.request(`/api/v1/games/${game!.id}/resume`, {
      method: 'POST',
      headers: { ...asUser(X.creator.userId), 'content-type': 'application/json' },
      body: '{}',
    });
    expect(resumed.ok).toBe(true);
    expect(commits().at(-1)).toMatchObject({ gameId: game!.id, importFrom: 'someone/lantern-game' });
    expect(agent.accepted).toEqual(['Instance/Lantern-Game']);
    expect(await (await start()).json()).toMatchObject({ id: game!.id });
    expect(games()).toHaveLength(1);
  });

  it('makes no game of a repository that GitHub does not show, or that is too large', async () => {
    const { start, answers, games, commits } = await world();
    answers.search = () => json({ repositories: [] });
    const missing = await start();
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'repository_not_found' });
    answers.search = () => json({ repositories: [{ ...found, tooLarge: true }] });
    expect((await start()).status).toBe(422);
    answers.search = () => json({ repositories: [{ ...found, empty: true }] });
    const empty = await start();
    expect(empty.status).toBe(422);
    expect(await empty.json()).toEqual({ error: 'repository_empty', message: 'This repository is empty.' });
    expect(games()).toEqual([]);
    expect(commits()).toEqual([]);
  });

  it('calls nobody who runs the studio for a fault of the original', async () => {
    const { start, answers, deps, games } = await world();
    const called = operatorCalls(deps);
    const gone = 'GitHub shows no public repository with this name.';
    answers.commit = () => refusal(gone, { original: true });
    const refused = await start();
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: 'repository_not_importable', message: gone });
    expect(called).toEqual([]);
    answers.commit = () => refusal('This studio can’t make a repository for the game yet.');
    expect((await start()).status).toBe(502);
    expect(called).toEqual(['refused']);
    expect(games()).toHaveLength(1);
  });
});

describe('an import that takes long', () => {
  const copying = {
    ...{ state: 'copying', creationStatus: 'creating', repo: null, agentAccess: 'unknown', retryAfterSec: 30 },
    message: 'This game is still being copied. Ask again in a minute.',
  };

  it('tells a second click that it is still copying, and finishes on a later one', async () => {
    const { start, answers, games, deps, app } = await world();
    const called = operatorCalls(deps);
    const { promise: slow, resolve: finish } = Promise.withResolvers<Response>();
    answers.commit = () => slow;
    const first = start();
    await vi.waitFor(() => expect(games()).toHaveLength(1));
    const [game] = games();
    answers.commit = () => json({ error: 'create_in_progress' }, 409);
    const second = await start();
    expect(second.status).toBe(202);
    expect(await second.json()).toMatchObject({ ...copying, id: game!.id, importedFrom: 'someone/lantern-game' });
    finish(copied());
    expect((await first).status).toBe(201);
    answers.commit = copied;
    const third = await start();
    expect(third.status).toBe(200);
    expect(await third.json()).toMatchObject({ id: game!.id, state: 'ready', agentAccess: 'ok' });

    answers.commit = () => json({ error: 'create_in_progress' }, 409);
    deps.db.update(schema.games).set({ repoUrl: null }).where(eq(schema.games.id, game!.id)).run();
    const headers = { ...asUser(X.creator.userId), 'content-type': 'application/json' };
    const resumed = await app.request(`/api/v1/games/${game!.id}/resume`, { method: 'POST', headers, body: '{}' });
    expect(resumed.status).toBe(409);
    expect(await resumed.json()).toMatchObject({ error: 'copy_in_progress', message: copying.message });
    expect(called).toEqual([]);
  });

  it('answers the same when it has waited long enough itself, but not when the commit service is away', async () => {
    const { start, answers, games, commits, deps } = await world();
    deps.registry.creationRetryDelaysMs = [0];
    answers.commit = () => Promise.reject(new DOMException('The operation timed out', 'TimeoutError'));
    const waited = await start();
    expect(waited.status).toBe(202);
    expect(await waited.json()).toMatchObject(copying);
    expect(commits()).toHaveLength(1);
    answers.commit = () => Promise.reject(new TypeError('fetch failed'));
    expect((await start()).status).toBe(502);
    answers.commit = copied;
    expect(await (await start()).json()).toMatchObject({ id: games()[0]!.id, state: 'ready' });
    expect(games()).toHaveLength(1);
  });

  it('says that an unheard copy stopped, and starts again only when asked', async () => {
    const { start, answers, commits, deps } = await world();
    const called = operatorCalls(deps);
    deps.registry.creationRetryDelaysMs = [0, 0];
    answers.commit = () => json({ error: 'import_stopped' }, 502);
    const stopped = await start();
    expect(stopped.status).toBe(502);
    expect(await stopped.json()).toMatchObject({
      error: 'repo_provisioning_failed',
      message: 'The copy stopped before it was done. Import the game again to continue.',
    });
    expect(commits()).toHaveLength(1);
    expect(called).toEqual([]);
    answers.commit = copied;
    expect(await (await start()).json()).toMatchObject({ state: 'ready' });
  });
});

describe('how many imports one person may start', () => {
  const nth = (at: number) => ({ repository: `someone/game-${at}` });

  it('counts new games only, not a busy GitHub, a missing name or a repeat', async () => {
    const { start, answers } = await world();
    vi.useFakeTimers({ toFake: ['Date'] });
    answers.search = () => json({ error: 'github_busy', retryAfterSec: 12 }, 429);
    for (let at = 0; at < 6; at += 1) expect((await start(nth(at))).status).toBe(429);
    answers.search = () => json({ repositories: [] });
    for (let at = 0; at < 6; at += 1) expect((await start(nth(at))).status).toBe(404);
    vi.setSystemTime(Date.now() + 61_000);
    answers.search = () => json({ repositories: [found] });
    for (let at = 0; at < 10; at += 1) expect((await start(nth(at))).status).toBe(201);
    expect((await start(nth(0))).status).toBe(200);
    const refused = await start(nth(10));
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: 'import_limit_reached' });
    expect((await start(nth(0))).status).toBe(200);
    expect((await start(nth(10), X.admin)).status).toBe(201);
  });

  it('asks somebody to wait who sends the request all the time', async () => {
    const { start, asked } = await world();
    for (let at = 0; at < 20; at += 1) expect((await start()).ok).toBe(true);
    const before = asked.length;
    const refused = await start();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: 'import_busy' });
    expect(asked).toHaveLength(before);
  });
});

describe('the copy after an import', () => {
  it('says that the agent account has no access, and invites it again on a repeat', async () => {
    const { start, agent, commits } = await world();
    agent.invited = ['instance/other'];
    expect(await (await start()).json()).toMatchObject({ agentAccess: 'missing' });
    expect(agent.accepted).toEqual([]);
    agent.invited.push('instance/lantern-game');
    expect(await (await start()).json()).toMatchObject({ agentAccess: 'ok' });
    agent.canPush = false;
    agent.invited = [];
    expect(await (await start()).json()).toMatchObject({ agentAccess: 'missing' });
    expect(commits()).toHaveLength(2);
  });

  it('archives the copy when its game is deleted', async () => {
    const { start, call, commits } = await world();
    const { id } = (await (await start()).json()) as { id: string };
    expect((await call(X.admin, 'POST', `/games/${id}/delist`)).status).toBe(200);
    expect(commits().at(-1)).toEqual({ kind: 'archive_game_repository', gameId: id, archived: true });
  });
});
