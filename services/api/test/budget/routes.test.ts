import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { asUser, makeApp, seedAccounts } from '../helpers.js';
import { ids, NOW, plan, RESETS_AT, worked } from './fixture.js';

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => vi.useRealTimers());

const status = (app: Awaited<ReturnType<typeof makeApp>>['app'], as: string, query = '') =>
  app.request(`/api/v1/budget/status${query}`, { headers: asUser(as) });

describe('GET /api/v1/budget/status', () => {
  it('answers the worked status in the friendly unit', async () => {
    const { app } = await makeApp(worked());
    const response = await status(app, ids.creator);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      dailyLimitActive: false,
      weeklyJobs: { newGames: 2, edits: 19, resetsAt: '2026-11-02T08:00:00.000Z' },
      remainingPercent: 40,
      unitLabel: 'energy',
      resetsAt: RESETS_AT,
      freeSlots: { new_game: 1, edit: 2 },
      queued: [],
      units: 20,
      label: 'energy',
    });
  });

  it("lets only an admin read another member's budget", async () => {
    const { app } = await makeApp(worked());
    expect((await status(app, ids.other, `?userId=${ids.creator}`)).status).toBe(403);
    const asAdmin = await status(app, ids.admin, `?userId=${ids.creator}`);
    expect(asAdmin.status).toBe(200);
    expect(await asAdmin.json()).toMatchObject({ remainingMicroUsd: 2_000_000 });
  });

  it('keeps dollars for admins', async () => {
    const { app } = await makeApp(worked());
    const asCreator = await status(app, ids.creator, '?unit=usd');
    expect(asCreator.status).toBe(403);
    expect(await asCreator.json()).toMatchObject({ error: 'unit_not_allowed' });
    const asAdmin = await status(app, ids.admin, `?userId=${ids.creator}&unit=usd`);
    expect(await asAdmin.json()).toMatchObject({ usd: 2 });
  });
});

describe('POST /api/v1/budget/estimate', () => {
  const request = (
    app: Awaited<ReturnType<typeof makeApp>>['app'],
    summary: string,
    complexity?: number,
    userId = ids.creator,
  ) =>
    app.request('/api/v1/budget/estimate', {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, summary, complexity }),
    });

  it('answers the worked estimate', async () => {
    const { app } = await makeApp(worked());
    const response = await request(app, 'add three new enemies and a boss');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      sizeClass: 'large',
      rangeUnits: [40, 90],
      confidence: 'low',
      fits: true,
      allowance: { rangePercent: null, remainingPercent: 0, overBalance: false },
    });
  });

  it.each([
    { dailyMicroUsd: 5_000_000, rangePercent: [30, 80], remainingPercent: 40 },
    { dailyMicroUsd: 0, rangePercent: null, remainingPercent: 0 },
  ])('uses the admitted complexity to warn over a configured $dailyMicroUsd allowance', async (scenario) => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: scenario.dailyMicroUsd }).run();
    const { app } = await makeApp(deps);
    const response = await request(app, 'fix the jump', 2);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sizeClass: 'medium',
      rangeUnits: [15, 40],
      fits: false,
      allowance: {
        rangePercent: scenario.rangePercent,
        remainingPercent: scenario.remainingPercent,
        overBalance: true,
      },
    });
  });

  it('keeps the daily balance warning off when only the weekly edit limit is exhausted', async () => {
    const deps = worked();
    const email = 'c@example.test';
    seedAccounts(deps, [{ kind: 'user', userId: ids.creator, platformRole: 'none', capability: 'creator', email }]);
    deps.db.insert(schema.weeklyJobBudgets).values({ email, newGames: 2, edits: 1 }).run();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: 5_000_000 }).run();
    const { app } = await makeApp(deps);
    const response = await request(app, 'fix the jump');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ fits: false, allowance: { overBalance: false } });
  });

  it('reports an overage even when the estimate and remaining balance round to the same percentage', async () => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: 5_000_000 }).run();
    deps.db
      .update(schema.sizeClasses)
      .set({ p80MicroUsd: 2_000_001 })
      .where(and(eq(schema.sizeClasses.kind, 'feature'), eq(schema.sizeClasses.sizeClass, 'medium')))
      .run();
    const { app } = await makeApp(deps);
    const response = await request(app, 'fix the jump', 2);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rangeUnits: [15, 20],
      allowance: { rangePercent: [30, 40], remainingPercent: 40, overBalance: true },
    });
  });

  it('quotes in budget units when rounded percentages would make a fitting edit look over balance', async () => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: 14_900 }).run();
    deps.db
      .update(schema.budgetLedger)
      .set({ amountMicroUsd: 4_900 })
      .where(eq(schema.budgetLedger.jobId, ids.running))
      .run();
    deps.db
      .update(schema.sizeClasses)
      .set({ p50MicroUsd: 8_000, p80MicroUsd: 9_000 })
      .where(and(eq(schema.sizeClasses.kind, 'feature'), eq(schema.sizeClasses.sizeClass, 'medium')))
      .run();
    const { app } = await makeApp(deps);

    const response = await request(app, 'fix the jump', 2);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rangeUnits: [0.1, 0.1],
      fits: true,
      allowance: { rangePercent: null, remainingPercent: 67, overBalance: false },
    });
  });

  it.each([
    { dailyMicroUsd: 15_000, spentMicroUsd: 10_000, remainingPercent: 33 },
    { dailyMicroUsd: 100, spentMicroUsd: 60, remainingPercent: 40 },
  ])('matches budget status for a small allowance ($dailyMicroUsd)', async (scenario) => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: scenario.dailyMicroUsd }).run();
    deps.db
      .update(schema.budgetLedger)
      .set({ amountMicroUsd: scenario.spentMicroUsd })
      .where(eq(schema.budgetLedger.jobId, ids.running))
      .run();
    const { app } = await makeApp(deps);

    const current = await status(app, ids.creator);
    expect(current.status).toBe(200);
    const balance = await current.json();
    expect(balance).toMatchObject({ remainingPercent: scenario.remainingPercent });

    const response = await request(app, 'fix the jump', 2);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      allowance: { remainingPercent: balance.remainingPercent, overBalance: true },
    });
  });

  it('uses rounded units when the daily allowance is below the display precision', async () => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: 100 }).run();
    deps.db
      .update(schema.sizeClasses)
      .set({ p50MicroUsd: 49, p80MicroUsd: 101 })
      .where(and(eq(schema.sizeClasses.kind, 'feature'), eq(schema.sizeClasses.sizeClass, 'medium')))
      .run();
    const { app } = await makeApp(deps);
    const response = await request(app, 'fix the jump', 2);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rangeUnits: [0, 0],
      fits: false,
      allowance: { rangePercent: null, remainingPercent: 0, overBalance: true },
    });
  });

  it('estimates for a delegated edit grant while respecting play-only access and delisting', async () => {
    const deps = worked();
    const email = 'o@example.test';
    seedAccounts(deps, [{ kind: 'user', userId: ids.other, platformRole: 'none', capability: 'creator', email }]);
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId: ids.game, email, access: 'play', updatedBy: ids.creator, updatedAt: NOW.toISOString() })
      .run();
    const { app } = await makeApp(deps);
    const estimateAsDelegate = () => request(app, 'fix the jump', 2, ids.other);
    expect((await estimateAsDelegate()).status).toBe(403);
    deps.db.update(schema.gameAccess).set({ access: 'edit' }).where(eq(schema.gameAccess.email, email)).run();
    expect((await estimateAsDelegate()).status).toBe(200);
    deps.db.update(schema.games).set({ delistedAt: NOW.toISOString() }).where(eq(schema.games.id, ids.game)).run();
    expect((await estimateAsDelegate()).status).toBe(404);
  });

  it('rejects complexity outside the admission request bounds', async () => {
    const { app } = await makeApp(worked());
    expect((await request(app, 'fix the jump', 6)).status).toBe(400);
  });

  it('answers 404 for an unknown game', async () => {
    const { app } = await makeApp(worked());
    const response = await app.request('/api/v1/budget/estimate', {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: 'g_18000000-0000-4000-8000-00000000ffff', summary: 'fix the jump' }),
    });
    expect(response.status).toBe(404);
  });

  it('refuses a game the caller cannot build', async () => {
    const { app } = await makeApp(worked());
    const response = await app.request('/api/v1/budget/estimate', {
      method: 'POST',
      headers: { ...asUser(ids.other), 'content-type': 'application/json' },
      body: JSON.stringify({ gameId: ids.game, summary: 'fix the jump' }),
    });
    expect(response.status).toBe(403);
  });
});

describe('queue_change', () => {
  // A medium change (p80 4000000) does not fit the 2000000 left today but fits tomorrow's allowance.
  it('queues an at_reset job that then shows in status', async () => {
    const deps = worked();
    deps.db.insert(schema.allowances).values({ userId: ids.creator, dailyMicroUsd: 5_000_000 }).run();
    const { app } = await makeApp(deps);
    const before = (await (await status(app, ids.creator)).json()) as { queued: string[]; freeSlots: object };
    expect(before.queued).toEqual([]);

    const create = (start: 'now' | 'at_reset') =>
      app.request('/api/v1/jobs', {
        method: 'POST',
        headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
        body: JSON.stringify({ gameId: ids.game, branchId: 'main', kind: 'feature', complexity: 2, plan, start }),
      });
    expect((await create('now')).status).toBe(402);
    const created = await create('at_reset');
    expect(created.status).toBe(202);
    const { jobId, state } = (await created.json()) as { jobId: string; state: string };
    expect(state).toBe('queued');

    const after = (await (await status(app, ids.creator)).json()) as { queued: string[]; freeSlots: object };
    expect(after.queued).toEqual([jobId]);
    expect(after.freeSlots).toEqual(before.freeSlots);
  });
});
