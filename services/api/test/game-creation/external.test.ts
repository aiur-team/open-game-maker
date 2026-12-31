import { readFileSync } from 'node:fs';

import { MAX_PLAN_STEPS } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { NullRepoProvisioner } from '../../src/games/repo-provisioner.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { resumeDraftTurns } from '../../src/new-game/draft-turns.js';
import { plannedIssues } from '../../src/build-order/plan.js';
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
const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../../packages/contracts/fixtures/scope/${name}.json`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
const choices = fixture('choices');
const plan = fixture('agreed');
delete plan.session_id;
delete plan.revision;
const ticket = (plan.tickets as Record<string, unknown>[])[0]!;

/** An app whose requests come from an agent that `owner` approved. */
async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, other]);
  deps.registry.principalResolvers.unshift(async (request) => {
    const userId = (request as unknown as Request).headers?.get('x-test-agent-of');
    return userId ? { ...owner, userId, agent: { id: 'agt_01JF0000000000000000000000' } } : null;
  });
  deps.registry.repoProvisioner = new NullRepoProvisioner();
  const answer = vi.fn();
  deps.draftConversation = { answer };
  const { app } = await makeApp(deps);
  const changed = vi.fn();
  deps.events.on('job.changed', changed);
  const post = (path: string, body?: unknown, user = owner) =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { ...asUser(user.userId), 'x-test-agent-of': user.userId, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const get = (path: string) => app.request(`/api/v1${path}`, { headers: asUser(owner.userId) });
  const submit = async (body: Record<string, unknown> = plan) => post('/game-drafts', { choices, plan: body });
  const build = async (draftId: string, draftRevision = 1) => {
    const created = await post('/games', {
      title: plan.title,
      repoVisibility: 'private',
      draftId,
      draftRevision,
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    return { id, resumed: await post(`/games/${id}/resume`) };
  };
  const revise = (draftId: string, revision: number, change: Record<string, unknown> = {}) =>
    post(`/game-drafts/${draftId}/plan`, { ...plan, ...change, session_id: draftId, revision });
  const jobs = () => deps.db.select().from(schema.jobs).all();
  return { deps, get, post, submit, build, revise, jobs, answer, changed };
}

// The first test pays for mounting every route context, which is slow on a loaded host.
const SLOW = { timeout: 60_000 };

it('takes a plan from an outside agent through the same steps, as a job that is not the studio’s', SLOW, async () => {
  const t = await setup();
  const submitted = await t.submit();
  expect(submitted.status).toBe(201);
  const { draftId, status } = (await submitted.json()) as { draftId: string; status: string };
  expect(status).toBe('agreed');
  // The agent held the conversation: our model never speaks in this draft, a restart included.
  resumeDraftTurns(t.deps);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(t.answer).not.toHaveBeenCalled();

  const { id, resumed } = await t.build(draftId);
  // No wizard is still open, so its job follows at once.
  expect(resumed.status).toBe(200);
  expect(t.jobs()).toMatchObject([
    { gameId: id, kind: 'new_game', worker: 'external', state: 'admitted', idempotencyKey: `scope:${draftId}:1` },
  ]);
  expect(JSON.parse(t.jobs()[0]!.plan)).toMatchObject({ title: plan.title, tickets: [{ title: ticket.title }] });
  expect(t.changed).toHaveBeenCalledWith(expect.objectContaining({ gameId: id, state: 'admitted' }));
  // Nobody here builds it: it holds none of the studio's budget or slots.
  expect(t.deps.db.select().from(schema.budgetLedger).all()).toEqual([]);
  expect(t.jobs()[0]!.releasedAt).not.toBeNull();
  // Handing the same in again, as after a lost answer, makes no second game or job.
  expect((await t.revise(draftId, 1)).status).toBe(200);
  expect((await t.build(draftId)).id).toBe(id);
  expect(t.jobs()).toHaveLength(1);
});

it('takes the next revision, before the game and after its tickets were filed', SLOW, async () => {
  const t = await setup();
  const { draftId } = (await (await t.submit()).json()) as { draftId: string };
  expect((await t.revise(draftId, 2, { summary: 'Two foxes.' })).status).toBe(200);
  const { id } = await t.build(draftId, 2);
  const job = t.jobs()[0]!;
  expect(JSON.parse(job.plan)).toMatchObject({ summary: 'Two foxes.' });

  t.deps.db.update(schema.jobs).set({ state: 'filed' }).run();
  t.changed.mockClear();
  const two = [ticket, { ...ticket, key: 'T2', dependsOn: ['T1'] }];
  expect((await t.revise(draftId, 3, { tickets: two })).status).toBe(200);
  expect(t.jobs()).toMatchObject([{ id: job.id, state: 'admitted' }]);
  expect(JSON.parse(t.jobs()[0]!.plan).tickets).toHaveLength(2);
  expect(t.changed).toHaveBeenCalledWith({ jobId: job.id, gameId: id, state: 'admitted' });
  expect(gameDrafts.get(t.deps.db, draftId)).toMatchObject({ revision: 3, gameId: id });
  // The command goes through every step each time; the game keeps its one job.
  expect((await t.build(draftId, 3)).id).toBe(id);
  expect(t.jobs()).toHaveLength(1);

  const stale = await t.revise(draftId, 3, { summary: 'Another plan.' });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: 'plan_revision_conflict', details: { revision: 3 } });
  t.deps.db.update(schema.jobs).set({ state: 'cancelled' }).run();
  expect(await (await t.revise(draftId, 4)).json()).toMatchObject({ error: 'plan_closed' });
});

it('refuses a plan with its reason, and leaves nothing behind', SLOW, async () => {
  const t = await setup();
  const refused = async (tickets: unknown[]) => {
    const response = await t.submit({ ...plan, tickets });
    expect(response.status).toBe(400);
    return ((await response.json()) as { message: string }).message;
  };
  expect(await refused([{ ...ticket, dependsOn: ['T9'] }])).toContain('unknown plan ticket dependency T9');
  expect(await refused([{ ...ticket, key: 'T1 -->' }])).toContain('may hold only letters');
  expect(await refused([{ ...ticket, key: 'new-game' }])).toContain('is reserved');
  expect(await refused([{ ...ticket, acceptanceCriteria: ['Ask kim@example.com.'] }])).toContain('email address');
  expect(t.deps.db.select().from(schema.gameDrafts).all()).toEqual([]);

  const { draftId } = (await (await t.submit()).json()) as { draftId: string };
  expect((await t.post(`/game-drafts/${draftId}/plan`, { ...plan, session_id: draftId }, other)).status).toBe(403);
  // A draft of the app stays with the app's own conversation.
  const inApp = gameDrafts.create(t.deps.db, { creatorId: owner.userId, choices: choices as never });
  expect(await (await t.revise(inApp.id, 1)).json()).toMatchObject({ error: 'draft_not_external' });
});

it('counts an outside game like any other, and gives the reason when none is left', SLOW, async () => {
  const t = await setup();
  for (let started = 0; started < 2; started += 1) {
    const { draftId } = (await (await t.submit()).json()) as { draftId: string };
    expect((await t.build(draftId)).resumed.status).toBe(200);
  }
  const refused = await t.submit();
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({ error: 'energy_limit_reached', window: 'week' });
  // Both games are being built although the studio lets one creator's jobs run one at a time.
  expect(t.jobs().map(({ state }) => state)).toEqual(['admitted', 'admitted']);
});

it('shows the tickets of an outside plan as the build order, without the request itself', SLOW, async () => {
  const t = await setup();
  const { draftId } = (await (await t.submit()).json()) as { draftId: string };
  const { id } = await t.build(draftId);
  const game = t.deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()!;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const jobId = t.jobs()[0]!.id;
  t.deps.db
    .insert(schema.jobTickets)
    .values([
      { jobId, key: 'new-game', issueNumber: 1, repo, sig: 'a' },
      { jobId, key: 'T1', issueNumber: 2, repo, sig: 'b' },
    ])
    .run();
  expect(plannedIssues(t.deps.db, game)).toEqual([2]);
});

// #4851: a plan held at most 12 steps, and a step could wait only for steps of its own plan.
it('takes a plan of 13 steps and one at the limit with every wait, and holds no slot for either', SLOW, async () => {
  const t = await setup();
  const steps = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...ticket,
      key: `S${index}`,
      dependsOn: index ? [`S${index - 1}`] : [],
    }));
  for (const count of [13, MAX_PLAN_STEPS]) {
    const { draftId } = (await (await t.submit({ ...plan, tickets: steps(count) })).json()) as { draftId: string };
    const { id } = await t.build(draftId);
    const job = t.jobs().find(({ gameId }) => gameId === id)!;
    expect(JSON.parse(job.plan).tickets).toMatchObject(steps(count).map(({ key, dependsOn }) => ({ key, dependsOn })));
    // As for a plan of one step: one job, which takes no place that a job of the studio could have.
    expect(job).toMatchObject({ worker: 'external', state: 'admitted', releasedAt: expect.any(String) });
  }
  expect(t.jobs()).toHaveLength(2);
  const over = await t.submit({ ...plan, tickets: steps(MAX_PLAN_STEPS + 1) });
  expect(over.status).toBe(400);
  expect(JSON.stringify(await over.json())).toContain(`A plan can have at most ${MAX_PLAN_STEPS} steps.`);
});

it('stores a wait for a ticket elsewhere, and tells the browser no name or number of it', SLOW, async () => {
  const t = await setup();
  const tickets = [ticket, { ...ticket, key: 'T2', dependsOn: ['T1', '#12', 'kit-hidden/ari-hidden#4815'] }];
  const { draftId } = (await (await t.submit({ ...plan, tickets })).json()) as { draftId: string };
  const { id } = await t.build(draftId);
  const job = t.jobs()[0]!;
  expect(JSON.parse(job.plan).tickets[1].dependsOn).toEqual(tickets[1]!.dependsOn);
  for (const path of [`/game-drafts/${draftId}`, `/jobs/${job.id}`, `/jobs?gameId=${id}`]) {
    const response = await t.get(path);
    expect(response.status, path).toBe(200);
    const text = await response.text();
    expect(text).toContain('["T1","#12","outside"]');
    expect(text).not.toMatch(/hidden|4815/u);
  }
});
