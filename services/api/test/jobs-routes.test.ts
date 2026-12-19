import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { asUser, demoteToPlayer, installUsers, makeApp, makeDeps } from './helpers.js';

const ids = {
  user: 'u_50000000-0000-4000-8000-000000000001',
  game: 'g_50000000-0000-4000-8000-000000000001',
  otherGame: 'g_50000000-0000-4000-8000-000000000002',
};

const plan = {
  title: 'Goblin camp',
  summary: 'Add the camp',
  scope: { included: ['camp'], excluded: [] },
  targetControls: ['enemy.color'],
  tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['loads'] }],
};

function setup(platformRole: 'admin' | 'none' = 'none') {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: '2026-11-01T16:00:00.000Z',
    })
    .run();
  installUsers(deps, [
    {
      kind: 'user',
      userId: ids.user,
      platformRole,
      capability: 'creator',
      email: 'creator@example.test',
    },
  ]);
  return deps;
}

async function createJob(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  overrides: Record<string, unknown> = {},
  userId = ids.user,
) {
  return app.request('/api/v1/jobs', {
    method: 'POST',
    headers: { ...asUser(userId), 'content-type': 'application/json' },
    body: JSON.stringify({
      gameId: ids.game,
      branchId: 'main',
      kind: 'feature',
      complexity: 1,
      plan,
      start: 'now',
      ...overrides,
    }),
  });
}

function registerSettingsDaemon(deps: ReturnType<typeof setup>) {
  deps.db.update(schema.games).set({ slug: 'settings-game' }).where(eq(schema.games.id, ids.game)).run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'settings-game',
      port: 12345,
      repo: 'owner/game',
      checkoutPath: '/fixture',
      unit: 'fixture',
      envFile: '/fixture',
      status: 'running',
      createdAt: '2026-11-01T16:00:00.000Z',
    })
    .run();
}

describe('jobs routes', () => {
  it.each([
    { amountMicroUsd: 14_000, usageMicroUsd: 6_000, reservationUnits: 0.1, reservationUsedPercent: 43 },
    { amountMicroUsd: 20_000, usageMicroUsd: 2_900, reservationUnits: 0.2, reservationUsedPercent: 15 },
    { amountMicroUsd: 4_000, usageMicroUsd: 1_000, reservationUnits: 0, reservationUsedPercent: 25 },
    { amountMicroUsd: 0, usageMicroUsd: 0, reservationUnits: 0, reservationUsedPercent: null },
  ])('keeps reservation usage accurate when the displayed reservation is $reservationUnits units', async (fixture) => {
    const deps = setup();
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };
    deps.db
      .update(schema.jobs)
      .set({
        usageMicroUsd: fixture.usageMicroUsd,
        reservation: JSON.stringify({ amountMicroUsd: fixture.amountMicroUsd, sizeClass: 'small', confidence: 'low' }),
      })
      .where(eq(schema.jobs.id, jobId))
      .run();

    const response = await app.request(`/api/v1/jobs/${jobId}`, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    const job = await response.json();
    expect(job).toMatchObject({
      reservationUnits: fixture.reservationUnits,
      reservationUsedPercent: fixture.reservationUsedPercent,
    });
    expect(job).not.toHaveProperty('usageMicroUsd');
    expect(job).not.toHaveProperty('reservation.amountMicroUsd');
  });

  it('returns only scoped daemon model configuration to callers who can read the job', async () => {
    const deps = setup();
    const route = {
      position: 1,
      backend: 'codex',
      model: 'first-model',
      effort: 'high',
    };
    const configuredModelRoutes = vi.fn().mockResolvedValue({
      observed_at: '2026-12-12T00:00:00Z',
      routes: [
        {
          ...route,
          accounts: ['private'],
          dispatch: 'private',
          source: 'priority',
        },
      ],
    });
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };
    registerSettingsDaemon(deps);
    deps.aiurClientForGame = vi.fn(async () => ({ configuredModelRoutes }) as unknown as AiurClient);
    const url = `/api/v1/jobs/${jobId}/model-settings`;

    expect((await app.request(url)).status).toBe(401);
    expect(configuredModelRoutes).not.toHaveBeenCalled();
    const response = await app.request(url, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ configuredRoutes: [route] });
    expect(deps.aiurClientForGame).toHaveBeenCalledExactlyOnceWith(ids.game);
    expect(configuredModelRoutes).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect((await app.request(url, { method: 'PATCH', headers: asUser(ids.user) })).status).toBe(404);
  });

  it('returns an explicit missing capability for unregistered or older Aiur daemons', async () => {
    const deps = setup();
    const configuredModelRoutes = vi
      .fn()
      .mockRejectedValue(new AiurHttpError(404, 'not_found', 'Missing endpoint', 'test'));
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };
    deps.aiurClientForGame = vi.fn(async () => ({ configuredModelRoutes }) as unknown as AiurClient);
    const url = `/api/v1/jobs/${jobId}/model-settings`;
    const headers = asUser(ids.user);

    const unregistered = await app.request(url, { headers });
    expect(unregistered.status).toBe(200);
    expect(await unregistered.json()).toEqual({ configuredRoutes: null });
    expect(deps.aiurClientForGame).not.toHaveBeenCalled();
    registerSettingsDaemon(deps);
    const older = await app.request(url, { headers });
    expect(older.status).toBe(200);
    expect(await older.json()).toEqual({ configuredRoutes: null });
    configuredModelRoutes.mockRejectedValueOnce(new AiurHttpError(500, 'unavailable', 'Unavailable', 'test'));
    const failed = await app.request(url, { headers });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({
      error: 'model_routes_unavailable',
    });
  });

  it('stores a typed editor opening once even when it shares a voice-session key', async () => {
    const deps = setup();
    const { app } = await makeApp(deps);
    const text = 'x'.repeat(4100);
    const request = {
      idempotencyKey: 'voice-edit:g_1:session',
      plan: { ...plan, summary: text.slice(0, 4000), scope: { included: [text], excluded: [] } },
    };
    const first = await createJob(app, request);
    const retry = await createJob(app, request);
    expect(first.status).toBe(202);
    expect(retry.status).toBe(202);
    const { jobId } = (await first.json()) as { jobId: string };
    const rows = deps.db.select().from(schema.buildChatMessages).where(eq(schema.buildChatMessages.jobId, jobId)).all();
    expect(rows.map(({ text }) => text)).toEqual([text]);
    expect(rows[0]?.mirrorState).toBe('sent');
    const different = await createJob(app, {
      ...request,
      plan: { ...request.plan, scope: { included: [`${text.slice(0, 4000)}different`], excluded: [] } },
    });
    expect(await different.json()).toMatchObject({ jobId, reused: true, samePlan: false });
  });

  it('does not reuse a job key across games', async () => {
    const deps = setup();
    const { app } = await makeApp(deps);
    const request = { idempotencyKey: 'voice-edit:g_1:session' };
    expect((await createJob(app, request)).status).toBe(202);
    deps.db
      .insert(schema.games)
      .values({
        id: ids.otherGame,
        ownerId: ids.user,
        title: 'Other game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T16:00:00.000Z',
      })
      .run();
    expect((await createJob(app, { ...request, gameId: ids.otherGame })).status).toBe(409);
  });
  it('admits a New Game after a draft when legacy daily caps are not configured', async () => {
    const deps = setup();
    deps.config.defaultDailyAllowanceConfigured = false;
    deps.db
      .insert(schema.draftBudget)
      .values({
        draftId: 'draft',
        userId: ids.user,
        capMicroUsd: 1_500_000,
        startedAt: new Date().toISOString(),
      })
      .run();
    const { app } = await makeApp(deps);
    expect((await createJob(app, { kind: 'new_game' })).status).toBe(202);
  }, 120_000);

  it('limits job creation attempts per user', async () => {
    const deps = setup();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'other',
        platformRole: 'none',
        capability: 'creator',
        email: 'other@example.test',
      },
    ]);
    const { app } = await makeApp(deps);
    for (let i = 0; i < 10; i++) expect((await createJob(app, { kind: 'scope' })).status).toBe(403);
    expect((await createJob(app, { kind: 'scope' })).status).toBe(429);
    expect((await createJob(app, { kind: 'scope' }, 'other')).status).toBe(403);
  }, 60_000);

  it('only exposes development jobs to editors, and hides delisted games from everyone else', async () => {
    const deps = setup();
    const guest = {
      kind: 'user' as const,
      userId: 'guest',
      platformRole: 'none' as const,
      capability: 'creator' as const,
      email: 'guest@example.test',
    };
    installUsers(deps, [guest]);
    const now = new Date();
    deps.db
      .insert(schema.user)
      .values({
        id: guest.userId,
        email: guest.email,
        name: 'Guest',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    deps.db
      .insert(schema.gameAccess)
      .values({
        gameId: ids.game,
        email: guest.email,
        access: 'play',
        updatedBy: ids.user,
        updatedAt: now.toISOString(),
      })
      .run();
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };
    const headers = asUser(guest.userId);
    expect((await app.request(`/api/v1/jobs?gameId=${ids.game}`, { headers })).status).toBe(403);
    expect((await app.request(`/api/v1/jobs/${jobId}`, { headers })).status).toBe(403);
    expect((await app.request(`/api/v1/jobs/${jobId}/model-settings`, { headers })).status).toBe(403);
    const active = await app.request('/api/v1/jobs?state=active', { headers });
    expect(((await active.json()) as { jobs: unknown[] }).jobs).toEqual([]);
    deps.db.update(schema.gameAccess).set({ access: 'edit' }).where(eq(schema.gameAccess.email, guest.email)).run();
    expect((await app.request(`/api/v1/jobs/${jobId}`, { headers })).status).toBe(200);
    deps.db.update(schema.games).set({ delistedAt: now.toISOString() }).where(eq(schema.games.id, ids.game)).run();
    expect((await app.request(`/api/v1/jobs/${jobId}`, { headers })).status).toBe(404);
  });

  it('does not expose job queues or plans to players of a listed game', async () => {
    const deps = setup();
    const player = 'u_50000000-0000-4000-8000-000000000099';
    deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: player,
        platformRole: 'none',
        capability: 'player',
        email: 'player@example.test',
      },
    ]);
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    const { jobId } = (await created.json()) as { jobId: string };
    expect((await app.request(`/api/v1/jobs?gameId=${ids.game}`, { headers: asUser(player) })).status).toBe(403);
    expect((await app.request(`/api/v1/jobs/${jobId}`, { headers: asUser(player) })).status).toBe(403);
    expect((await app.request('/api/v1/jobs?state=active', { headers: asUser(player) })).status).toBe(403);
    demoteToPlayer(deps, 'creator@example.test');
    expect(
      (
        await app.request(`/api/v1/jobs/${jobId}`, {
          method: 'PATCH',
          headers: { ...asUser(ids.user), 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
  });
  it('enforces the configured daily New Game limit through the public route', async () => {
    const deps = setup();
    deps.config.testerNewGamesPerDay = 1;
    deps.db
      .insert(schema.games)
      .values({
        id: ids.otherGame,
        ownerId: ids.user,
        title: 'Other',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2020-01-01T00:00:00.000Z',
      })
      .run();
    const { app } = await makeApp(deps);
    expect((await createJob(app, { kind: 'new_game' })).status).toBe(202);
    const refused = await createJob(app, { kind: 'new_game', gameId: ids.otherGame });
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ error: 'energy_limit_reached', window: 'day' });
  });

  it('limits each creator independently while allowing a second creator to start', async () => {
    const deps = setup();
    const secondUser = 'u_50000000-0000-4000-8000-000000000002';
    deps.db
      .insert(schema.games)
      .values({
        id: ids.otherGame,
        ownerId: secondUser,
        title: 'Other game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T16:00:00.000Z',
      })
      .run();
    deps.db
      .insert(schema.allowances)
      .values([
        { userId: ids.user, dailyMicroUsd: 100_000_000 },
        { userId: secondUser, dailyMicroUsd: 100_000_000 },
      ])
      .run();
    installUsers(deps, [
      {
        kind: 'user',
        userId: secondUser,
        platformRole: 'none',
        capability: 'creator',
        email: 'second@example.test',
      },
    ]);
    const { app } = await makeApp(deps);

    expect(await (await createJob(app)).json()).toMatchObject({ state: 'admitted' });
    expect(await (await createJob(app, { gameId: ids.otherGame }, secondUser)).json()).toMatchObject({
      state: 'admitted',
    });
    expect(await (await createJob(app)).json()).toMatchObject({ state: 'queued' });
  });
  it('does not admit a later request ahead of the creator’s ready queued job', async () => {
    const deps = setup();
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 100_000_000 }).run();
    const { app } = await makeApp(deps);
    const first = (await (await createJob(app)).json()) as { jobId: string };
    const older = (await (await createJob(app)).json()) as { state: string };
    expect(older.state).toBe('queued');
    deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, first.jobId)).run();
    const later = (await (await createJob(app)).json()) as { state: string };
    expect(later.state).toBe('queued');
  });
  it('honors a configured creator limit for direct admission', async () => {
    const deps = setup();
    deps.config.creatorJobLimit = 2;
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 100_000_000 }).run();
    const { app } = await makeApp(deps);
    expect(await (await createJob(app)).json()).toMatchObject({ state: 'admitted' });
    expect(await (await createJob(app, { kind: 'new_game' })).json()).toMatchObject({ state: 'admitted' });
    expect(await (await createJob(app)).json()).toMatchObject({ state: 'queued' });
  });
  it('queues a second job from the same creator even in a different slot', async () => {
    const deps = setup();
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 100_000_000 }).run();
    const { app } = await makeApp(deps);
    const first = await createJob(app);
    expect(await first.json()).toMatchObject({ state: 'admitted' });
    const second = await createJob(app, { kind: 'new_game' });
    const queued = (await second.json()) as { jobId: string };
    expect(queued).toMatchObject({ state: 'queued', position: 1 });
    const read = await app.request(`/api/v1/jobs/${queued.jobId}`, { headers: asUser(ids.user) });
    expect(await read.json()).toMatchObject({ state: 'queued', position: 1 });
  });
  it('rejects arbitrary scope jobs on the public job route', async () => {
    const { app } = await makeApp(setup());
    const response = await createJob(app, { kind: 'scope' });
    expect(response.status).toBe(403);
  });

  it("serves the web app's game and active jobs query strings", async () => {
    const deps = setup();
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 20_000_000 }).run();
    const { app } = await makeApp(deps);

    const created = await createJob(app);
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };
    deps.db
      .insert(schema.jobProjections)
      .values({
        jobId,
        daemonSlug: 'owner-game',
        ticket: '142',
        stage: 'building',
        stageText: 'Building',
        phase: 'work',
        progressPercent: 40,
        reasonLabels: '[]',
        updatedAt: '2026-11-01T16:00:00.000Z',
      })
      .run();
    deps.db
      .insert(schema.commands)
      .values([
        {
          decisionId: 'decision-open-1',
          jobId,
          daemonSlug: 'owner-game',
          version: 1,
          question: 'Which gate?',
          options: '[]',
          recommend: null,
          status: 'open',
          openedAt: '2026-11-01T16:00:00.000Z',
          answeredAt: null,
        },
        {
          decisionId: 'decision-open-2',
          jobId,
          daemonSlug: 'owner-game',
          version: 1,
          question: 'Which moon?',
          options: '[]',
          recommend: null,
          status: 'open',
          openedAt: '2026-11-01T16:01:00.000Z',
          answeredAt: null,
        },
        {
          decisionId: 'decision-answered',
          jobId,
          daemonSlug: 'owner-game',
          version: 1,
          question: 'Which path?',
          options: '[]',
          recommend: null,
          status: 'answered',
          openedAt: '2026-11-01T15:00:00.000Z',
          answeredAt: '2026-11-01T15:01:00.000Z',
        },
      ])
      .run();
    deps.db
      .insert(schema.games)
      .values({
        id: ids.otherGame,
        ownerId: ids.user,
        title: 'Other game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T16:00:00.000Z',
      })
      .run();
    const otherCreated = await createJob(app, { gameId: ids.otherGame });
    expect(otherCreated.status).toBe(202);
    const { jobId: otherJobId } = (await otherCreated.json()) as { jobId: string };

    const byGame = await app.request(`/api/v1/jobs?gameId=${ids.game}`, { headers: asUser(ids.user) });
    expect(byGame.status).toBe(200);
    expect(await byGame.json()).toMatchObject({
      jobs: [{ id: jobId, stage: 'building', phase: 'work', openRequestCount: 2 }],
    });

    const active = await app.request('/api/v1/jobs?state=active', { headers: asUser(ids.user) });
    expect(active.status).toBe(200);
    const activeBody = (await active.json()) as { jobs: { id: string }[] };
    expect(activeBody.jobs.map(({ id }) => id).sort()).toEqual([jobId, otherJobId].sort());
    expect(activeBody.jobs).toContainEqual(
      expect.objectContaining({ id: jobId, stage: 'building', phase: 'work', openRequestCount: 2 }),
    );

    const read = await app.request(`/api/v1/jobs/${jobId}`, { headers: asUser(ids.user) });
    expect(await read.json()).toMatchObject({
      id: jobId,
      plan: { targetControls: ['enemy.color'] },
      stageText: 'Building',
      progressPercent: 40,
      openRequestCount: 2,
    });

    deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, jobId)).run();
    const afterCompletion = await app.request('/api/v1/jobs?state=active', { headers: asUser(ids.user) });
    expect(afterCompletion.status).toBe(200);
    expect(await afterCompletion.json()).toMatchObject({ jobs: [{ id: otherJobId }] });
  });

  it('returns no active jobs when the user has no visible games', async () => {
    const deps = setup();
    deps.db.delete(schema.games).where(eq(schema.games.id, ids.game)).run();
    const { app } = await makeApp(deps);

    const response = await app.request('/api/v1/jobs?state=active', { headers: asUser(ids.user) });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jobs: [] });
  });

  it('returns the allowance refusal body at the top level', async () => {
    const deps = setup();
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 5_000_000 }).run();
    const { app } = await makeApp(deps);
    const response = await createJob(app, { complexity: 3 });
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      error: 'allowance_exceeded',
      remainingUnits: 50,
      offers: ['trim', 'split', 'queue', 'ask_admin'],
    });
  });

  it('edits and cancels only a queued job, releasing its reservation', async () => {
    const deps = setup();
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 20_000_000 }).run();
    const { app } = await makeApp(deps);
    const created = await createJob(app, { start: 'at_reset' });
    const { jobId } = (await created.json()) as { jobId: string };
    const nextPlan = { ...plan, title: 'Changed camp' };

    const patched = await app.request(`/api/v1/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ plan: nextPlan }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ plan: { title: 'Changed camp' } });

    const cancelled = await app.request(`/api/v1/jobs/${jobId}/cancel`, {
      method: 'POST',
      headers: asUser(ids.user),
    });
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ state: 'cancelled' });
    expect(
      deps.db
        .select()
        .from(schema.budgetLedger)
        .all()
        .map(({ kind }) => kind),
    ).toEqual(['reservation', 'release']);
  });

  it('does not edit a queued planner child after its issue has been staged', async () => {
    const deps = setup();
    const { app } = await makeApp(deps);
    const created = await createJob(app, { start: 'at_reset' });
    const { jobId } = (await created.json()) as { jobId: string };
    deps.db
      .update(schema.jobs)
      .set({ idempotencyKey: 'planner:j_parent:starter', aiurIssueNumber: 42 })
      .where(eq(schema.jobs.id, jobId))
      .run();
    const response = await app.request(`/api/v1/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ plan: { ...plan, title: 'Changed' } }),
    });
    expect(response.status).toBe(409);
    expect(JSON.parse(deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get()!.plan).title).toBe(
      plan.title,
    );
  });

  it('lets an admin raise a filed job cap through its daemon', async () => {
    const deps = setup('admin');
    deps.db.insert(schema.allowances).values({ userId: ids.user, dailyMicroUsd: 20_000_000 }).run();
    const setSpendCap = vi.fn().mockResolvedValue({ amount: '2.000000', currency: 'USD' });
    deps.aiurClientForGame = async () => ({ setSpendCap }) as unknown as AiurClient;
    const { app } = await makeApp(deps);
    const created = await createJob(app);
    const { jobId } = (await created.json()) as { jobId: string };
    deps.db
      .update(schema.jobs)
      .set({
        state: 'paused_budget',
        pausedReason: 'budget_exhausted',
        aiurRepo: 'owner/game',
        aiurIssueNumber: 142,
        aiurSpendCapMicroUsd: 1_500_000,
      })
      .where(eq(schema.jobs.id, jobId))
      .run();

    const response = await app.request(`/api/v1/jobs/${jobId}/raise-cap`, {
      method: 'POST',
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
      body: JSON.stringify({ amountMicroUsd: 2_000_000 }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ state: 'running', hardCapMicroUsd: 2_000_000 });
    expect(setSpendCap).toHaveBeenCalledWith('142', '2.000000');
  });
});
