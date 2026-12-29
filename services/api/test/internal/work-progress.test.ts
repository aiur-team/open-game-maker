import { createWorkEventLog } from '@ogm/builder';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { ASK_AFTER_MS, listMissing, OLD_AFTER_MS } from '../../src/worker-progress/reports.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

afterEach(() => vi.useRealTimers());

const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };
const ticket = { repo: 'owner/games', issue: 142 };
const read = '/internal/work/progress?repo=owner/games&issue=142';

async function setup() {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const post = (body: object) =>
    app.request('/internal/work/progress', { method: 'POST', headers, body: JSON.stringify({ ...ticket, ...body }) });
  const get = async (url = read) => (await (await app.request(url, { headers })).json()) as Record<string, unknown>;
  return { deps, app, post, get };
}

// #3934: the server keeps the last number, its time and its reason, going down included.
it('keeps the last number, time and reason behind the internal token', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T10:00:00Z') });
  const { app, post, get } = await setup();
  expect((await app.request(read)).status).toBe(401);
  expect((await app.request('/internal/work/progress', { method: 'POST' })).status).toBe(401);
  expect((await app.request('/internal/work/progress/missing')).status).toBe(401);

  expect((await post({ percent: 60, reason: 'tests pass, review left' })).status).toBe(200);
  expect((await post({ percent: 40, reason: 'review found\nrework' })).status).toBe(200);
  expect((await post({ percent: 40 })).status).toBe(400);
  expect((await post({ percent: 101, reason: 'over' })).status).toBe(400);
  expect((await get()).report).toEqual({
    percent: 40,
    reason: 'review found rework',
    agent: 'worker',
    at: '2026-12-26T10:00:00.000Z',
  });
});

it('stores a reason without secrets', async () => {
  const { post, get } = await setup();
  await post({ percent: 10, reason: `started with ghp_${'a1'.repeat(12)}` });
  expect((await get()).report).toMatchObject({ reason: 'started with [hidden]' });
});

// The question goes on a prompt sent anyway, and only to an agent that has been quiet on a ticket still open.
it('asks only after ten quiet minutes, never a closed ticket', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T10:00:00Z') });
  const { deps, post, get } = await setup();
  expect((await get()).ask).toBe(true);
  await post({ percent: 20, reason: 'reading' });
  expect((await get()).ask).toBe(false);
  vi.setSystemTime(Date.now() + ASK_AFTER_MS);
  expect((await get()).ask).toBe(true);
  createWorkEventLog(deps.db).record(ticket, 'ticket.closed');
  expect((await get()).ask).toBe(false);
  expect(OLD_AFTER_MS).toBe(30 * 60_000);
});

it('lists which agent, step and error left a ticket without a number, until it reports', async () => {
  const { deps, post, get } = await setup();
  const failed = { agent: 'executor', failed: { step: 'review', error: 'no estimate' } };
  await post(failed);
  await post(failed);
  expect(createWorkEventLog(deps.db).list(ticket, 'progress.failed')).toHaveLength(1);
  expect((await get('/internal/work/progress/missing')).missing).toEqual([
    { ...ticket, agent: 'executor', step: 'review', error: 'no estimate', at: expect.any(String) },
  ]);
  expect(listMissing(deps.db, Date.now() + 25 * 60 * 60_000)).toEqual([]);
  await post({ percent: 70, reason: 'back' });
  expect((await get('/internal/work/progress/missing')).missing).toEqual([]);
});

it('never asks a job that is out of budget or finished', async () => {
  const { deps, get } = await setup();
  const job = {
    id: 'j_3934',
    gameId: 'g',
    branchId: 'main',
    creatorId: 'u',
    kind: 'feature' as const,
    complexity: 1,
    state: 'paused_budget' as const,
    start: 'now' as const,
    slot: 'edit' as const,
    plan: '{}',
    reservation: '{}',
    hardCapMicroUsd: 0,
    aiurRepo: 'Owner/Games',
    aiurIssueNumber: 142,
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
  };
  deps.sqlite.pragma('foreign_keys = OFF');
  deps.db.insert(schema.jobs).values(job).run();
  expect((await get()).ask).toBe(false);
  deps.db.update(schema.jobs).set({ state: 'done' }).run();
  expect((await get()).ask).toBe(false);
  deps.db.update(schema.jobs).set({ state: 'running' }).run();
  expect((await get()).ask).toBe(true);
});
