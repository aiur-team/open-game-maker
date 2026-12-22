import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// One ticket's model, class and effort in its chat's Ticket tab (#2158): read from and written to its `model:` labels.
const owner = 'u_21580000-0000-4000-8000-000000000001';
const outsider = 'u_21580000-0000-4000-8000-000000000002';
const qa = 'u_21580000-0000-4000-8000-000000000003';
const game = 'g_21580000-0000-4000-8000-000000000001';
const at = '2026-12-21T10:00:00.000Z';
const routes = [
  { position: 1, backend: 'claude', model: 'opus-5-5', effort: null, source: 'agent.priority' },
  { position: 2, backend: 'codex', model: 'gpt-6.1-terra', effort: null, source: 'agent.priority' },
];
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const options = [
  { backend: 'claude', models: ['opus-5-5'], efforts },
  { backend: 'codex', models: ['gpt-6.1-terra'], efforts },
];

async function setup(
  labels: string[],
  routesRead: () => Promise<unknown> = async () => ({ observed_at: at, routes }),
  config: Partial<ReturnType<typeof makeDeps>['config']> = {},
) {
  const deps = makeDeps();
  Object.assign(deps.config, { instanceOwnerId: owner, ...config });
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: owner,
      title: 'Forest',
      slug: 'forest',
      githubOwner: 'fixture',
      githubRepo: 'shared',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  installUsers(
    deps,
    [owner, outsider, qa].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: userId === qa ? ('qa' as const) : ('none' as const),
      capability: 'creator' as const,
      email: `${userId}@example.test`,
    })),
  );
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      state === 'open'
        ? [
            {
              ticket: '12',
              title: 'Forest road',
              labels: ['game:forest'],
              closedAt: null,
              updatedAt: at,
              outcome: null,
              url: 'https://github.com/fixture/shared/issues/12',
            },
          ]
        : [],
  });
  deps.registry.coreAiurClient = {
    configuredModelRoutes: routesRead,
  } as unknown as AiurClient;
  const reviewLabels = vi.fn(async () => labels);
  const ticketModelWriter = vi.fn(async (_repo: string, _ticket: string, next: string[]) => {
    labels = [...labels.filter((label) => !label.startsWith('model:')), ...next];
  });
  deps.registry.reviewLabels = reviewLabels;
  deps.registry.ticketModelWriter = ticketModelWriter;
  const { app } = await makeApp(deps);
  const headers = (as: string) => ({ ...asUser(as), cookie: 'session=test', 'content-type': 'application/json' });
  const get = (as = owner, ticket = '12') =>
    app.request(`/api/v1/games/${game}/tickets/${ticket}/model`, { headers: headers(as) });
  const put = (body: unknown, as = owner) =>
    app.request(`/api/v1/games/${game}/tickets/12/model`, {
      method: 'PUT',
      headers: headers(as),
      body: JSON.stringify(body),
    });
  return { get, put, ticketModelWriter };
}

it("reads the ticket's labels back as its model, beside the reader's Settings default", async () => {
  const { get } = await setup(['game:forest', 'model:claude-opus-5-5', 'model:high']);
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    value: { backend: 'claude', model: 'opus-5-5', effort: 'high' },
    effort: null,
    default: null,
    options,
    editable: true,
  });
});

it("keeps a rung's effort label when the ticket has no model label yet", async () => {
  const { get } = await setup(['game:forest', 'phase:mock', 'model:low']);
  expect(await (await get()).json()).toMatchObject({ value: null, effort: 'low' });
});

it('fails closed when the labels cannot be written or the routes read', async () => {
  const value = { backend: 'claude', model: 'opus-5-5', effort: 'high' };
  const failing = await setup(['model:claude']);
  failing.ticketModelWriter.mockRejectedValueOnce(new Error('github down'));
  expect((await failing.put(value)).status).toBe(503);
  const unread = await setup(['model:claude'], async () => {
    throw new Error('aiur down');
  });
  expect((await unread.put(value)).status).toBe(503);
  expect(await (await unread.get()).json()).toMatchObject({ value: null, options: null });
  expect(unread.ticketModelWriter).not.toHaveBeenCalled();
});

// aiur is off in production, and the Ticket tab hid the control for as long as only aiur could list the models.
it("sets the ticket's model from this host's own routes while aiur is off, and stays off without any", async () => {
  const aiur = async () => {
    throw new Error('aiur called');
  };
  const agentRoutes = [{ backend: 'claude', account: 'login-a', model: 'opus-5-6', ranked: true }];
  const { get, put, ticketModelWriter } = await setup(['model:low'], aiur, { aiurEnabled: false, agentRoutes });
  const value = { backend: 'claude', model: 'opus-5-6', effort: 'high' };
  expect((await put(value)).status).toBe(200);
  expect(ticketModelWriter).toHaveBeenCalledWith('fixture/shared', '12', ['model:claude-opus-5-6', 'model:high']);
  const text = await (await get()).text();
  expect(JSON.parse(text)).toMatchObject({ value, editable: true, options: [{ models: ['opus-5-6'] }] });
  expect(text).not.toContain('login-a');

  const off = await setup(['model:low'], aiur, { aiurEnabled: false });
  expect(await (await off.get()).json()).toMatchObject({ source: 'off', options: null, editable: false });
  expect((await off.put(value)).status).toBe(409);
  expect(off.ticketModelWriter).not.toHaveBeenCalled();
});

it('replaces the ticket model labels with the pick, and refuses one aiur does not list', async () => {
  const { get, put, ticketModelWriter } = await setup(['game:forest', 'model:claude-opus-5-5', 'model:high']);
  const value = { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' };
  const saved = await put(value);
  expect(saved.status).toBe(200);
  expect(ticketModelWriter).toHaveBeenCalledWith('fixture/shared', '12', ['model:codex-gpt-6.1-terra', 'model:medium']);
  expect((await (await get()).json()).value).toEqual(value);

  expect((await put({ backend: 'codex', model: 'opus-5-5', effort: null })).status).toBe(422);
  expect((await put({ backend: 'claude', model: null, effort: 'turbo' })).status).toBe(400);
  expect(ticketModelWriter).toHaveBeenCalledTimes(1);
});

it("keeps another maker out of the ticket's model", async () => {
  const { get, put, ticketModelWriter } = await setup(['model:claude']);
  expect((await get(outsider)).status).toBe(404);
  expect((await put({ backend: 'claude', model: null, effort: null }, outsider)).status).toBe(404);
  expect((await get(owner, '99')).status).toBe(404);
  // A QA account outside the game is refused both ways.
  expect((await get(qa)).status).toBe(403);
  expect((await put({ backend: 'claude', model: null, effort: null }, qa)).status).toBe(403);
  expect(ticketModelWriter).not.toHaveBeenCalled();
});
