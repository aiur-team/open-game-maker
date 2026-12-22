import { readFileSync } from 'node:fs';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { isAgentRoute } from '../../src/app/agent-routes.js';
import type { RepoProvisioner } from '../../src/app/registry.js';
import { createGameRow } from '../../src/games/games.js';
import { NullRepoProvisioner, ProvisioningRefusedError } from '../../src/games/repo-provisioner.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { writeQaState } from '../../src/qa/state.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from '../helpers.js';

const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  displayName: 'Owner',
  email: 'owner@example.com',
  platformRole: 'none',
  capability: 'creator',
};
const other: TestUser = { ...owner, userId: 'u-other', email: 'other@example.com' };
const choices = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'floating islands',
  players: 'single' as const,
  pov: 'isometric',
};
const agreed = JSON.parse(
  readFileSync(new URL('../../../../packages/contracts/fixtures/scope/agreed.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

/** A provisioner that fails its first `failures` calls with `error`, then provisions. */
function flaky(failures: number, error: () => Error) {
  const real = new NullRepoProvisioner();
  let left = failures;
  const provisioner: RepoProvisioner & { calls: number } = {
    calls: 0,
    async provision(game) {
      provisioner.calls += 1;
      if (left > 0) {
        left -= 1;
        throw error();
      }
      return real.provision(game);
    },
  };
  return provisioner;
}

async function setup(provisioner: RepoProvisioner = new NullRepoProvisioner()) {
  const deps = makeDeps();
  installUsers(deps, [owner, other]);
  deps.registry.repoProvisioner = provisioner;
  deps.registry.creationRetryDelaysMs = [0, 0];
  const sendExecutorThreadMessage = vi.fn(async () => ({ delivery: 'queued' }));
  deps.registry.coreAiurClient = { sendExecutorThreadMessage } as never;
  const draft = gameDrafts.create(deps.db, { creatorId: owner.userId, choices });
  gameDrafts.agree(deps.db, draft.id, { ...agreed, session_id: draft.id });
  const { app } = await makeApp(deps);
  const request = (path: string, init: { method?: string; body?: unknown; user?: TestUser } = {}) =>
    app.request(`/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: { ...asUser((init.user ?? owner).userId), 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  const create = () =>
    request('/games', {
      method: 'POST',
      body: { title: 'Sky Hop', repoVisibility: 'private', draftId: draft.id },
    });
  const resume = (gameId: string, user = owner) => request(`/games/${gameId}/resume`, { method: 'POST', user });
  const state = () => ({
    games: deps.db.select().from(schema.games).all(),
    jobs: deps.db.select().from(schema.jobs).where(eq(schema.jobs.kind, 'new_game')).all(),
    draft: gameDrafts.get(deps.db, draft.id)!,
  });
  // A game older than the wizard's finishing window: its creator's wizard is gone, so it reads as stopped.
  const age = (gameId: string) =>
    deps.db
      .update(schema.games)
      .set({ createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString() })
      .where(eq(schema.games.id, gameId))
      .run();
  const listed = async () =>
    ((await (await request('/games')).json()) as { games: { id: string; creationStatus: string }[] }).games;
  return { deps, draft, request, create, resume, state, listed, age, sendExecutorThreadMessage };
}

// One working game: a repository, the draft completed, and exactly one `new_game` job built from its agreed scope.
function expectOneWorkingGame(state: ReturnType<Awaited<ReturnType<typeof setup>>['state']>) {
  expect(state.games).toHaveLength(1);
  expect(state.games[0]).toMatchObject({ title: 'Sky Hop', repoUrl: expect.stringMatching(/^https:/) });
  expect(state.draft).toMatchObject({ status: 'promoted', gameId: state.games[0]!.id });
  expect(state.jobs).toHaveLength(1);
  expect(state.jobs[0]).toMatchObject({ gameId: state.games[0]!.id, idempotencyKey: `scope:${state.draft.id}:1` });
  expect(JSON.parse(state.jobs[0]!.plan)).toMatchObject({ title: agreed.title, summary: agreed.summary });
}

// The first test pays for mounting every route context, which is slow on a loaded host.
describe('resumable game creation', { timeout: 60_000 }, () => {
  it('keeps a game whose repository step failed, with its answers attached, and resumes it', async () => {
    // Three dropped connections outlast the automatic retries.
    const provisioner = flaky(3, () => new Error('connection reset'));
    const t = await setup(provisioner);
    const failed = await t.create();
    expect(failed.status).toBe(502);
    const { details } = (await failed.json()) as { details: { gameId: string } };
    expect(t.state().games.map(({ id }) => id)).toEqual([details.gameId]);
    expect(t.state().draft.gameId).toBe(details.gameId);
    expect(await t.listed()).toMatchObject([{ id: details.gameId, creationStatus: 'failed' }]);

    const resumed = await t.resume(details.gameId);
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toMatchObject({ game: { id: details.gameId, creationStatus: 'ready' } });
    expectOneWorkingGame(t.state());
  });

  it('resumes a game that stopped after its repository, before Finish completed the draft', async () => {
    const t = await setup();
    const created = await t.create();
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(t.state().draft.status).toBe('agreed');
    // The creator's wizard is still saving picks and filing the build: neither stopped nor resumable yet.
    expect(await t.listed()).toMatchObject([{ id, creationStatus: 'creating' }]);
    expect((await t.resume(id)).status).toBe(409);
    t.age(id);
    expect(await t.listed()).toMatchObject([{ id, creationStatus: 'failed' }]);

    expect((await t.resume(id)).status).toBe(200);
    expectOneWorkingGame(t.state());
    expect(await t.listed()).toMatchObject([{ id, creationStatus: 'ready' }]);
  });

  it('resumes a game whose draft completed but whose build was never filed', async () => {
    const t = await setup();
    const { id } = (await (await t.create()).json()) as { id: string };
    expect(
      (await t.request(`/game-drafts/${t.draft.id}/attach-game`, { method: 'POST', body: { gameId: id } })).status,
    ).toBe(200);
    expect((await t.request(`/game-drafts/${t.draft.id}/complete`, { method: 'POST' })).status).toBe(204);
    expect(t.state().jobs).toHaveLength(0);
    t.age(id);

    expect((await t.resume(id)).status).toBe(200);
    expectOneWorkingGame(t.state());
  });

  it('never makes a second repository or job when a step runs twice', async () => {
    const provisioner = flaky(0, () => new Error('unused'));
    const t = await setup(provisioner);
    const { id } = (await (await t.create()).json()) as { id: string };
    t.age(id);
    expect((await t.resume(id)).status).toBe(200);
    expect((await t.resume(id)).status).toBe(200);
    // A retried Finish whose first response was lost reuses the game its draft already holds.
    const again = await t.create();
    expect(((await again.json()) as { id: string }).id).toBe(id);
    // The wizard's own Finish, after a resume already filed the build, reuses that job.
    const finish = await t.request('/jobs', {
      method: 'POST',
      body: {
        gameId: id,
        branchId: 'main',
        kind: 'new_game',
        complexity: agreed.complexity,
        plan: JSON.parse(t.state().jobs[0]!.plan),
        start: 'now',
        idempotencyKey: `scope:${t.draft.id}:1`,
      },
    });
    expect(finish.status).toBe(202);
    expect(await finish.json()).toMatchObject({ reused: true });
    expect(provisioner.calls).toBe(1);
    expectOneWorkingGame(t.state());
  });
});

it('rejects creation from a stale prepared plan revision without writing a game row', async () => {
  const t = await setup();
  gameDrafts.reopen(t.deps.db, t.draft.id);
  gameDrafts.agree(t.deps.db, t.draft.id, { ...agreed, session_id: t.draft.id, revision: 2 });
  const create = (draftRevision: number) =>
    t.request('/games', {
      method: 'POST',
      body: { title: 'Sky Hop', repoVisibility: 'private', draftId: t.draft.id, draftRevision },
    });
  expect((await create(1)).status).toBe(409);
  expect(t.state().games).toEqual([]);
  expect((await create(2)).status).toBe(201);
  expect(t.state().draft).toMatchObject({ revision: 2, gameId: t.state().games[0]!.id });
});

describe('resumable game creation: retries, operators and old games', { timeout: 60_000 }, () => {
  it('retries a short failure by itself', async () => {
    const provisioner = flaky(2, () => new Error('connection reset'));
    const t = await setup(provisioner);
    const created = await t.create();
    expect(created.status).toBe(201);
    expect(provisioner.calls).toBe(3);
    expect(t.sendExecutorThreadMessage).not.toHaveBeenCalled();
  });

  it('tells the Executor about a failure only an operator can clear, and stays resumable', async () => {
    const provisioner = flaky(1, () => new ProvisioningRefusedError(403, undefined));
    const t = await setup(provisioner);
    const failed = await t.create();
    expect(failed.status).toBe(502);
    const { details } = (await failed.json()) as { details: { gameId: string; operator: string } };
    expect(details).toMatchObject({ retryable: false, operator: 'permission' });
    expect(provisioner.calls).toBe(1);
    expect(t.sendExecutorThreadMessage).toHaveBeenCalledWith(
      expect.objectContaining({ client_request_id: `game-create:${details.gameId}:permission` }),
      expect.anything(),
    );
    expect(t.deps.lines).toContainEqual(
      expect.objectContaining({ event: 'game-create-needs-operator', gameId: details.gameId, reason: 'permission' }),
    );

    expect((await t.resume(details.gameId)).status).toBe(200);
    expectOneWorkingGame(t.state());
  });

  it('resumes a game that failed before resumable creation existed, with no database edits', async () => {
    const t = await setup();
    // Rows like this were left by the old create route and by the QA account setup: no repository, no draft.
    const legacy = createGameRow(t.deps.db, { ownerId: owner.userId, title: 'QA Review', repoVisibility: 'private' });
    expect((await t.listed()).find(({ id }) => id === legacy.id)).toMatchObject({ creationStatus: 'failed' });
    expect((await t.resume(legacy.id)).status).toBe(200);
    expect(t.state().games.find(({ id }) => id === legacy.id)).toMatchObject({
      repoUrl: expect.stringMatching(/^https:/),
    });
    expect((await t.listed()).find(({ id }) => id === legacy.id)).toMatchObject({ creationStatus: 'ready' });
  });

  it("puts the QA account's own game in the instance repository when it is resumed", async () => {
    const t = await setup();
    const qaGame = createGameRow(t.deps.db, { ownerId: owner.userId, title: 'QA Review', repoVisibility: 'private' });
    writeQaState(t.deps.db, {
      userId: owner.userId,
      email: owner.email,
      gameId: qaGame.id,
      decisions: [],
      received: [],
    });
    t.deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, qaGame.id)).run();
    expect((await t.resume(qaGame.id)).status).toBe(200);
    expect(t.state().games.find(({ id }) => id === qaGame.id)).toMatchObject({
      githubOwner: 'instance',
      githubRepo: 'games',
      githubPath: 'games/qa-review',
      repoUrl: 'https://github.com/instance/games',
      test: true,
    });
  });

  it('needs a fresh sign-in, like every route that starts agent work', () => {
    expect(isAgentRoute('/api/v1/games/g_1/resume', 'POST')).toBe(true);
  });

  it('lets only the owner resume', async () => {
    const t = await setup(flaky(3, () => new ProvisioningRefusedError(409, 'create_fenced')));
    const { details } = (await (await t.create()).json()) as { details: { gameId: string } };
    expect([403, 404]).toContain((await t.resume(details.gameId, other)).status);
  });

  it('refuses a second resume while one runs', async () => {
    let release!: () => void;
    const real = new NullRepoProvisioner();
    const gate = new Promise<void>((resolve) => (release = resolve));
    const t = await setup({ provision: async (game) => (await gate, real.provision(game)) });
    const legacy = createGameRow(t.deps.db, { ownerId: owner.userId, title: 'Sky Hop', repoVisibility: 'private' });
    const first = t.resume(legacy.id);
    await vi.waitFor(async () => expect((await t.resume(legacy.id)).status).toBe(409));
    release();
    expect((await first).status).toBe(200);
  });

  it('answers a refused build admission with the refusal and stays resumable', async () => {
    const t = await setup();
    const { id } = (await (await t.create()).json()) as { id: string };
    t.age(id);
    const { defaultDailyAllowanceMicroUsd, defaultDailyAllowanceConfigured } = t.deps.config;
    Object.assign(t.deps.config, { defaultDailyAllowanceMicroUsd: 0, defaultDailyAllowanceConfigured: true });
    expect((await t.resume(id)).status).toBe(402);
    expect(t.state().jobs).toHaveLength(0);
    expect(await t.listed()).toMatchObject([{ id, creationStatus: 'failed' }]);
    Object.assign(t.deps.config, { defaultDailyAllowanceMicroUsd, defaultDailyAllowanceConfigured });
    expect((await t.resume(id)).status).toBe(200);
    expectOneWorkingGame(t.state());
  });
});
