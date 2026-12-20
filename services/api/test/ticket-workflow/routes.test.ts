import { AiurUnavailableError, type AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const user = 'u_29540000-0000-4000-8000-000000000001';
const qaCreator = 'u_29540000-0000-4000-8000-000000000003';
const qaPlayer = 'u_29540000-0000-4000-8000-000000000004';
const outsider = 'u_29540000-0000-4000-8000-000000000002';
const game = 'g_29540000-0000-4000-8000-000000000001';
const at = '2026-12-16T10:00:00.000Z';

const instance = {
  ticket: { identifier: '12', title: 'Forest road', url: 'https://github.com/fixture/shared/issues/12' },
  definition: {
    id: 'request-ladder',
    stages: [
      { id: 'mock', lane: 'request', needs: [], work: 'private prompt' },
      { id: 'mock_review', lane: 'request', needs: ['mock'], gate: { authority: 'human_required' } },
      { id: 'prototype', lane: 'request', needs: ['mock_review'] },
    ],
  },
  current: { mock: 'a', mock_review: 'b' },
  attempts: [
    { id: 'a', stage: 'mock', lane: 'request', status: 'completed', round: 1, output: 'private output' },
    { id: 'b', stage: 'mock_review', lane: 'request', status: 'waiting', round: 2, command_id: 'dec_1' },
  ],
  skipped: [],
  reviewers: { mock_review: 'requester' },
};

async function setup(
  result: unknown = instance,
  timelineUrl: string | null = 'https://github.com/fixture/shared/issues/12',
) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = user;
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: user,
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
    [user, outsider, qaCreator, qaPlayer].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: userId === qaCreator || userId === qaPlayer ? ('qa' as const) : ('none' as const),
      capability: userId === qaPlayer ? ('player' as const) : ('creator' as const),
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
  const workflow = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const ticketDetail = vi.fn(async () => ({
    identifier: '12',
    url: timelineUrl,
    timeline: [
      { at, kind: 'round_started', label: null, detail: null },
      { at: null, kind: 'closed', label: 'Undated' },
    ],
    media: [{ url: '/private/media' }],
  }));
  deps.aiurClientForGame = async () => ({ workflow, ticketDetail }) as unknown as AiurClient;
  const { app } = await makeApp(deps);
  const get = (ticket: string, principal = user, activity = false) =>
    app.request(`/api/v1/games/${game}/tickets/${ticket}/workflow${activity ? '?activity=1' : ''}`, {
      headers: { ...asUser(principal), cookie: 'session=test' },
    });
  const timeline = (ticket: string, principal = user, activity = false) =>
    app.request(`/api/v1/games/${game}/tickets/${ticket}/timeline${activity ? '?activity=1' : ''}`, {
      headers: { ...asUser(principal), cookie: 'session=test' },
    });
  return { get, timeline, workflow, ticketDetail, deps };
}

it('projects the current attempt, skips skipped stages, and hides an agent review', async () => {
  const changed = {
    ...instance,
    definition: {
      ...instance.definition,
      stages: [
        ...instance.definition.stages,
        { id: 'agent_review', lane: 'request', needs: ['prototype'], gate: { authority: 'human_required' } },
      ],
    },
    current: { mock: 'new', mock_review: 'b', agent_review: 'agent' },
    attempts: [
      ...instance.attempts,
      { id: 'new', stage: 'mock', lane: 'request', status: 'running', round: 2 },
      { id: 'agent', stage: 'agent_review', lane: 'request', status: 'waiting', round: 1, command_id: 'secret_agent' },
    ],
    skipped: ['prototype'],
    reviewers: { mock_review: 'requester', agent_review: 'agent' },
  };
  const result = await (await (await setup(changed)).get('12')).json();
  expect(result.workflow.stages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'mock', status: 'running', round: 2 }),
      expect.objectContaining({ id: 'prototype', status: 'skipped' }),
      expect.objectContaining({ id: 'agent_review', status: 'waiting' }),
    ]),
  );
  expect(JSON.stringify(result)).not.toContain('secret_agent');
});

it('fails closed when a same-number response is from another repository or has no repository identity', async () => {
  for (const url of ['https://github.com/other/repo/issues/12', null]) {
    const bad = { ...instance, ticket: { ...instance.ticket, url } };
    const { get, timeline } = await setup(bad, url);
    expect((await get('12')).status).toBe(503);
    expect((await timeline('12')).status).toBe(503);
  }
});

it('preserves the existing agent-route denial for QA accounts', async () => {
  const { get, timeline } = await setup();
  for (const read of [get, timeline]) {
    expect((await read('12', qaCreator)).status).toBe(403);
    expect((await read('12', qaPlayer)).status).toBe(403);
  }
});

it('returns the current scoped stages and the exact pending creator review without internal data', async () => {
  const { get, workflow } = await setup();
  const response = await get('12');
  expect(response.status, await response.clone().text()).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({
    workflow: {
      title: 'Forest road',
      stages: [
        { id: 'mock', status: 'completed' },
        { id: 'mock_review', status: 'waiting', round: 2 },
        { id: 'prototype', status: 'pending' },
      ],
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/private|prompt|output|dec_1/);
  expect(workflow).toHaveBeenCalledWith('12', 'fixture/shared', expect.any(AbortSignal));
});

it('does not read another game’s ticket or expose the workflow to an outsider', async () => {
  const { get, workflow } = await setup();
  expect((await get('99')).status).toBe(404);
  expect((await get('12', outsider)).status).toBe(404);
  expect(workflow).not.toHaveBeenCalled();
});

it('distinguishes no instance from a failed daemon and refuses a mismatched ticket', async () => {
  expect(await (await (await setup(null)).get('12')).json()).toEqual({ workflow: null });
  expect((await (await setup(new AiurUnavailableError('http://127.0.0.1', 'offline'))).get('12')).status).toBe(503);
  const wrong = { ...instance, ticket: { identifier: '99', title: 'Other' } };
  expect((await (await setup(wrong)).get('12')).status).toBe(503);
});

it('reads the scoped timeline without copying ticket media', async () => {
  const { timeline, ticketDetail } = await setup();
  const response = await timeline('12');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ timeline: [{ at, kind: 'round_started', label: null, quote: null }] });
  expect(ticketDetail).toHaveBeenCalledWith('12', expect.any(AbortSignal), { project: 'fixture/shared' });
  expect((await timeline('99')).status).toBe(404);
  expect((await timeline('12', outsider)).status).toBe(404);
});

it('shows the exact creator request only when a same-game, same-repository job proves the opening', async () => {
  const { get, deps } = await setup();
  const insert = (id: string, repo: string, opening: string) =>
    deps.db
      .insert(schema.jobs)
      .values({
        id,
        gameId: game,
        branchId: 'main',
        creatorId: user,
        kind: 'feature',
        complexity: 1,
        state: 'running',
        start: 'now',
        slot: 'edit',
        plan: JSON.stringify({ summary: opening, scope: { included: [opening] } }),
        reservation: '{}',
        hardCapMicroUsd: 0,
        aiurRepo: repo,
        aiurIssueNumber: 12,
        createdAt: at,
        updatedAt: at,
      })
      .run();
  insert('j_other', 'other/repo', 'Unrelated request');
  expect((await (await get('12')).json()).workflow.request).toBeNull();
  insert('j_own', 'fixture/shared', 'Make the road bend wider');
  expect((await (await get('12')).json()).workflow.request).toBe('Make the road bend wider');
});
