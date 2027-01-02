import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { creatorHoldsSlot } from '../../src/jobs/creator-slot.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { asUser, makeApp } from '../helpers.js';
import { EDIT, ids, setup as plannedGame } from '../worker-progress/planned-game.js';

// #5036: a released game gets a plan for its further work. 64 is a ticket of an ordinary request, 70 one filed by hand.
const step = (key: string, dependsOn: string[] = []) => ({
  key,
  title: `Title of ${key}`,
  skills: ['gm-core'],
  dependsOn,
  acceptanceCriteria: ['It works'],
});
const plan = (tickets: unknown[], summary = 'A pond and a boat.') => ({
  title: 'The pond',
  summary,
  scope: { included: ['a pond'], excluded: ['combat'] },
  complexity: 2,
  tickets,
});
const PLAN = plan([
  { key: 'bright', issue: 64, dependsOn: ['pond'] },
  { key: 'hand', issue: 70, dependsOn: [] },
  step('pond'),
  step('boat', ['pond', 'hand']),
]);

async function setup() {
  const { deps, get } = await plannedGame([EDIT]);
  deps.registry.principalResolvers.unshift(async (request) => {
    const userId = (request as unknown as Request).headers?.get('x-test-agent-of');
    return userId
      ? {
          kind: 'user',
          userId,
          displayName: 'Kit',
          email: `${userId}@example.test`,
          platformRole: 'none',
          capability: 'creator',
          agent: { id: 'agt_01JF0000000000000000000000' },
        }
      : null;
  });
  const { app } = await makeApp(deps);
  const changed = vi.fn();
  deps.events.on('job.changed', changed);
  const post = async (path: string, body?: unknown, user = ids.owner, agent = true) => {
    const response = await app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: {
        ...asUser(user),
        ...(agent && { 'x-test-agent-of': user }),
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const submit = (body: unknown = PLAN, user?: string, agent?: boolean) =>
    post(`/games/${ids.game}/plan`, body, user, agent);
  const plans = () => deps.db.select().from(schema.jobs).where(eq(schema.jobs.worker, 'external')).all();
  /** What intake records: the parent, then the steps without a ticket. */
  const file = (jobId: string, parent: number, steps: Record<string, number>) => {
    deps.db
      .update(schema.jobs)
      .set({ state: 'filed', backend: 'github', aiurRepo: 'fixture/shared', aiurIssueNumber: parent })
      .where(eq(schema.jobs.id, jobId))
      .run();
    for (const [key, issueNumber] of Object.entries({ 'new-game': parent, ...steps }))
      deps.db.insert(schema.jobTickets).values({ jobId, key, issueNumber, repo: 'fixture/shared', sig: 's' }).run();
  };
  return { deps, get, post, submit, plans, file, changed };
}

const SLOW = { timeout: 60_000 };

it.each([true, false])('takes a plan for a game that exists from its owner (by an agent: %s)', SLOW, async (agent) => {
  const t = await setup();
  const handedIn = await t.submit(PLAN, ids.owner, agent);
  expect(handedIn.status).toBe(201);
  const [job] = t.plans();
  expect(handedIn.body).toEqual({
    planId: job!.id,
    created: true,
    steps: [{ key: 'bright', issue: 64 }, { key: 'hand', issue: 70 }, { key: 'pond' }, { key: 'boat' }],
  });
  // No new game is asked for, and the game itself stays the studio's.
  expect(job).toMatchObject({ gameId: ids.game, kind: 'feature', state: 'admitted', worker: 'external' });
  expect(gameDrafts.isExternal(t.deps.db, ids.game)).toBe(false);
  // Intake hears of it, which files an outside agent's plan without a queue label.
  expect(t.changed.mock.calls).toEqual([[{ jobId: job!.id, gameId: ids.game, state: 'admitted' }]]);
  expect(t.deps.db.select().from(schema.budgetLedger).all()).toEqual([]);
  // The studio works on none of it, so its open steps must not keep the owner from asking for something else.
  t.deps.db.update(schema.jobTickets).set({ terminalState: 'done' }).run();
  t.deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, EDIT.id)).run();
  t.file(job!.id, 80, { pond: 81, boat: 82 });
  expect(creatorHoldsSlot(t.deps.db, ids.owner, 1)).toBe(false);
});

it('takes it from nobody else, not even from someone who may edit the game', SLOW, async () => {
  const t = await setup();
  expect((await t.submit(PLAN, ids.other)).status).toBe(404);
  const [email, at] = [`${ids.other}@example.test`, new Date('2026-12-31T10:00:00.000Z')];
  t.deps.db
    .insert(schema.user)
    .values({ id: ids.other, name: 'Ari', email, emailVerified: true, createdAt: at, updatedAt: at })
    .run();
  t.deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: ids.game,
      email,
      access: 'edit',
      updatedBy: ids.owner,
      updatedAt: at.toISOString(),
    })
    .run();
  expect((await t.submit(PLAN, ids.other)).status).toBe(403);
  expect(t.plans()).toEqual([]);
});

it('changes nothing when the same plan comes twice, and keeps an older plan beside a new one', SLOW, async () => {
  const t = await setup();
  const [first, again] = await Promise.all([t.submit(), t.submit()]);
  expect([first.status, again.status].sort()).toEqual([200, 201]);
  expect(t.plans()).toHaveLength(1);
  const older = t.plans()[0]!;
  t.file(older.id, 80, { pond: 62, boat: 63 });
  const filed = t.plans()[0]!;
  const repeated = await t.submit();
  expect(repeated).toMatchObject({ status: 200, body: { planId: older.id, created: false } });
  expect(repeated.body.steps).toContainEqual({ key: 'pond', issue: 62 });
  expect(t.plans()).toEqual([filed]);
  expect(t.changed).toHaveBeenCalledTimes(1);

  const newer = await t.submit(plan([{ key: 'pond', issue: 62, dependsOn: ['bright'] }, step('bright')]));
  expect(newer.status).toBe(201);
  t.file(newer.body.planId, 90, { bright: 71 });
  expect(t.plans().find(({ id }) => id === older.id)).toEqual(filed);
  const { tickets } = (await t.get('/build-order/plan')).body;
  expect(tickets.map(({ id, needs }: Record<string, unknown>) => [id, needs])).toEqual([
    // The newest plan that names a ticket says what it waits for.
    ['62', ['71']],
    ['63', ['62', '70']],
    ['64', ['62']],
    ['70', []],
    ['71', []],
  ]);
});

it('says why it refuses a plan, and keeps none of it', SLOW, async () => {
  const t = await setup();
  const refused = async (tickets: unknown[]) => {
    const { status, body } = await t.submit(plan(tickets));
    expect(status).toBe(400);
    return JSON.stringify(body);
  };
  // 71 is another game's ticket in the same repository.
  expect(await refused([{ key: 'a', issue: 71, dependsOn: [] }])).toContain('#71 is no ticket of this game');
  expect(await refused([{ key: 'a', issue: 999, dependsOn: [] }])).toContain('#999 is no ticket of this game');
  expect(
    await refused([
      { key: 'a', issue: 64, dependsOn: [] },
      { key: 'b', issue: 64, dependsOn: [] },
    ]),
  ).toContain('two steps point at #64');
  expect(await refused([step('a', ['b'])])).toContain('unknown plan ticket dependency b');
  expect(await refused([{ ...step('a'), issue: 64 }])).toContain('leave it out');
  expect(await refused([{ key: 'a', dependsOn: [] }])).toContain('has no ticket yet');
  t.deps.registry.trackerTicket = async () => {
    throw new Error('GitHub is down');
  };
  expect((await t.submit(plan([{ key: 'a', issue: 999, dependsOn: [] }]))).status).toBe(503);
  expect(t.plans()).toEqual([]);
});

it('closes its own tickets when it is stopped, never one it points at', SLOW, async () => {
  const t = await setup();
  const { planId } = (await t.submit()).body;
  const findByMarkers = vi.fn(async (_repo: string, _job: string, key: string) =>
    key === 'new-game' ? { number: 80 } : null,
  );
  const cancel = vi.fn(async () => ({ applied: true }));
  Object.assign(t.deps.registry, { issueStateWriter: { findByMarkers } });
  Object.assign(t.deps.registry.workRunner!, { cancel });
  // GitHub stopped the filing after the parent.
  expect((await t.post(`/jobs/${planId}/cancel`)).status).toBe(200);
  expect(findByMarkers.mock.calls.map(([, , key]) => key)).toEqual(['new-game', 'pond', 'boat']);
  expect(cancel.mock.calls.map(([ref]: unknown[]) => ref)).toEqual([{ repo: 'fixture/shared', issue: 80 }]);
  // A stopped plan no longer claims the tickets it pointed at.
  t.deps.db.update(schema.jobs).set({ aiurRepo: 'fixture/shared' }).where(eq(schema.jobs.id, planId)).run();
  expect((await t.get('/build-order')).body.plan).toBeUndefined();
  // The same plan again would be no news, so it must not look as if it were handed in.
  expect(await t.submit()).toMatchObject({ status: 409, body: { error: 'plan_closed' } });
});

// #4852: the steps were always listed by their numbers, so by when they were filed.
it('keeps the order the maker gave the steps, also when one is added', SLOW, async () => {
  const t = await setup();
  await t.submit();
  const jobId = t.plans()[0]!.id;
  t.file(jobId, 80, { pond: 81 });
  const order = async () => {
    const { tickets } = (await t.get('/build-order/plan')).body as { tickets: { number: number }[] };
    return tickets.map(({ number }) => number);
  };
  const move = (body: unknown, user?: string) => t.post(`/games/${ids.game}/build-order/plan/move`, body, user);
  expect(await order()).toEqual([64, 70, 81]);

  expect(await move({ step: 81, before: 64 })).toEqual({ status: 200, body: { steps: [81, 64, 70] } });
  expect(await move({ step: 64, before: null })).toEqual({ status: 200, body: { steps: [81, 70, 64] } });
  t.deps.db.update(schema.jobTickets).set({ terminalState: 'done' }).where(eq(schema.jobTickets.issueNumber, 81)).run();
  t.deps.db
    .insert(schema.jobTickets)
    .values({ jobId, key: 'boat', issueNumber: 82, repo: 'fixture/shared', sig: 's' })
    .run();
  expect(await order()).toEqual([81, 70, 64, 82]);

  expect((await move({ step: 81, before: 999 })).status).toBe(404);
  expect((await move({ step: 81 })).status).toBe(400);
  expect((await move({ step: 82, before: 81 }, ids.other)).status).toBe(404);
  expect(await order()).toEqual([81, 70, 64, 82]);
});
