import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { postRound } from '../../src/review-rounds/store.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const game = 'g_70000000-0000-4000-8000-000000000001';
const at = '2026-12-16T10:00:00.000Z';
const id = (n: number) => `dec_${n.toString(16).padStart(16, '0')}`;

function decision(n: number, ticket: string, status = 'open'): Decision {
  return {
    decision_id: id(n),
    version: 1,
    ticket: { identifier: ticket },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: 'Which look?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    recommendation: null,
    context: { long_context_markdown: CREATOR_AUDIENCE_MARKER },
    answer: null,
    active_answer: null,
    created_at: at,
    decision_status: status,
  } as Decision;
}

async function setup() {
  const deps = makeDeps();
  deps.config.instanceOwnerId = owner;
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: owner,
      title: 'Home',
      slug: 'home',
      githubOwner: 'fixture',
      githubRepo: 'home',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'home',
      repo: 'fixture/home',
      checkoutPath: '/tmp/fixture',
      unit: 'home',
      envFile: '/tmp/fixture.env',
      port: 10001,
      status: 'running',
      createdAt: at,
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
  ]);
  const ticket = {
    ticket: '12',
    title: 'Ticket',
    labels: ['game:home'],
    closedAt: null as string | null,
    updatedAt: at,
    outcome: 'Closed',
    url: 'https://example.test/issue',
  };
  // The list can remain cached after the tracker has observed a close.
  deps.registry.trackerTickets = async () => ({ stale: false, tickets: [{ ...ticket, closedAt: null }] });
  deps.registry.trackerTicket = async () => ticket;
  const decisions = [decision(1, '12'), decision(2, '13'), decision(3, '12', 'moot')];
  const fresh = { decision: decisions[0]! };
  const message = vi.fn(async () => ({}));
  const client = {
    decisions: async () => decisions,
    decision: async () => fresh.decision,
    message,
  } as unknown as AiurClient;
  deps.aiurClientForGame = async () => client;
  const { app } = await makeApp(deps);
  const read = () => app.request('/api/v1/me/tasks', { headers: asUser(owner) });
  const ask = () =>
    app.request(`/api/v1/games/${game}/commands/${id(1)}/missing-media`, {
      method: 'POST',
      headers: asUser(owner),
    });
  return { deps, app, read, ask, ticket, fresh, message };
}

it('includes only the verified live media-less Command as one Task and leaves the older feed unchanged', async () => {
  const { app, read } = await setup();
  const page = (await (await read()).json()) as { tasks: { identity: { command_id: string } }[] };
  expect(page.tasks.map(({ identity }) => identity.command_id)).toEqual([id(1)]);
  const old = (await (
    await app.request('/api/v1/me/commands?includeQuestions=1', { headers: asUser(owner) })
  ).json()) as {
    commands: unknown[];
  };
  expect(old.commands).toEqual([]);
});

it('checks the ticket again before asking the worker and refuses a close after the feed read', async () => {
  const { read, ask, ticket, message } = await setup();
  await read();
  ticket.closedAt = at;
  expect((await ask()).status).toBe(409);
  expect(message).not.toHaveBeenCalled();
});

it('does not send a Task request after the game is rebound to a repo reusing the ticket and Command', async () => {
  const { deps, app, read, message } = await setup();
  const page = (await (await read()).json()) as { tasks: { identity: { command_id: string } }[] };
  expect(page.tasks.map(({ identity }) => identity.command_id)).toEqual([id(1)]);
  deps.db.update(schema.games).set({ githubRepo: 'replacement' }).where(eq(schema.games.id, game)).run();
  deps.db
    .update(schema.gameDaemons)
    .set({ repo: 'fixture/replacement' })
    .where(eq(schema.gameDaemons.slug, 'home'))
    .run();
  const query = new URLSearchParams({
    task_repo: 'fixture/home',
    task_daemon: 'home',
    task_ticket: '12',
    task_command: id(1),
    task_version: '1',
  });
  const response = await app.request(`/api/v1/games/${game}/commands/${id(1)}/missing-media?${query}`, {
    method: 'POST',
    headers: asUser(owner),
  });
  expect(response.status).toBe(409);
  expect(message).not.toHaveBeenCalled();
});

it('checks the game binding again after the fresh ticket lookup', async () => {
  const { deps, app, read, ticket, message } = await setup();
  await read();
  deps.registry.trackerTicket = async () => {
    deps.db.update(schema.games).set({ githubRepo: 'replacement' }).where(eq(schema.games.id, game)).run();
    deps.db
      .update(schema.gameDaemons)
      .set({ repo: 'fixture/replacement' })
      .where(eq(schema.gameDaemons.slug, 'home'))
      .run();
    return ticket;
  };
  const query = new URLSearchParams({
    task_repo: 'fixture/home',
    task_daemon: 'home',
    task_ticket: '12',
    task_command: id(1),
    task_version: '1',
  });
  const response = await app.request(`/api/v1/games/${game}/commands/${id(1)}/missing-media?${query}`, {
    method: 'POST',
    headers: asUser(owner),
  });
  expect(response.status).toBe(409);
  expect(message).not.toHaveBeenCalled();
});

it('does not request missing round media after the ticket closes', async () => {
  const { deps, app, read, ticket, message } = await setup();
  postRound(deps.db, {
    id: 'round',
    gameId: game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: at,
  });
  await read();
  ticket.closedAt = at;
  const response = await app.request(`/api/v1/games/${game}/review-rounds/round/missing-media`, {
    method: 'POST',
    headers: asUser(owner),
  });
  expect(response.status).toBe(409);
  expect(message).not.toHaveBeenCalled();
});

it('does not send a linked-round Task request after the repository changes', async () => {
  const { deps, app, read, fresh, message } = await setup();
  postRound(deps.db, {
    id: 'round',
    gameId: game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: at,
  });
  fresh.decision.context = { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${decisionKeyMarker('round')}` };
  const page = (await (await read()).json()) as { tasks: { identity: { command_id: string } }[] };
  expect(page.tasks.map(({ identity }) => identity.command_id)).toEqual([id(1)]);
  const query = new URLSearchParams({
    task_repo: 'fixture/home',
    task_daemon: 'home',
    task_ticket: '12',
    task_command: id(1),
    task_version: '1',
  });
  const ask = () =>
    app.request(`/api/v1/games/${game}/review-rounds/round/missing-media?${query}`, {
      method: 'POST',
      headers: asUser(owner),
    });
  expect((await ask()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  deps.db.update(schema.games).set({ githubRepo: 'replacement' }).where(eq(schema.games.id, game)).run();
  deps.db
    .update(schema.gameDaemons)
    .set({ repo: 'fixture/replacement' })
    .where(eq(schema.gameDaemons.slug, 'home'))
    .run();
  expect((await ask()).status).toBe(409);
  expect(message).toHaveBeenCalledTimes(1);
});

it('asks only while the fresh decision still matches the live Task', async () => {
  const { ask, fresh, message } = await setup();
  expect((await ask()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  fresh.decision = decision(1, '12', 'moot');
  expect((await ask()).status).not.toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
});
