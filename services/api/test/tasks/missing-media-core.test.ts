import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

it('rejects a core Task media request after its daemon switches repositories', async () => {
  const deps = makeDeps();
  const owner = 'u_70000000-0000-4000-8000-000000000001';
  const id = 'dec_0000000000000001';
  deps.config.instanceOwnerId = owner;
  installUsers(deps, [
    { kind: 'user', userId: owner, capability: 'creator', platformRole: 'none', email: 'owner@example.test' },
  ]);
  const ticket = {
    ticket: '12',
    title: 'Ticket',
    labels: [],
    closedAt: null as string | null,
    updatedAt: '2026-12-16T00:00:00Z',
    outcome: '',
    url: 'https://example.test/12',
  };
  deps.registry.trackerTickets = async (_repo, status) => ({
    stale: false,
    tickets: status === 'open' ? [ticket] : [],
  });
  deps.registry.trackerTicket = async () => ticket;
  const decision = {
    decision_id: id,
    version: 1,
    ticket: { identifier: '12' },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: 'Which?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    context: { long_context_markdown: CREATOR_AUDIENCE_MARKER },
    answer: null,
    active_answer: null,
    created_at: '2026-12-16T00:00:00Z',
    decision_status: 'open',
  } as Decision;
  const message = vi.fn(async () => ({}));
  const client = {
    decisions: async () => [decision],
    decision: async () => decision,
    message,
  } as unknown as AiurClient;
  deps.registry.coreAiurClients = [{ id: 'pc', client, repo: { owner: 'fixture', name: 'old' } }];
  const { app } = await makeApp(deps);
  const page = (await (await app.request('/api/v1/me/tasks', { headers: asUser(owner) })).json()) as {
    tasks: { identity: { command_id: string } }[];
  };
  expect(page.tasks.map(({ identity }) => identity.command_id)).toEqual([id]);
  const query = new URLSearchParams({
    daemon: 'pc',
    task_repo: 'fixture/old',
    task_daemon: 'pc',
    task_ticket: '12',
    task_command: id,
    task_version: '1',
  });
  const ask = () =>
    app.request(`/api/v1/core/commands/${id}/missing-media?${query}`, {
      method: 'POST',
      headers: asUser(owner),
    });
  expect((await ask()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  ticket.closedAt = '2026-12-16T00:00:00Z';
  expect((await ask()).status).toBe(409);
  ticket.closedAt = null;
  deps.registry.coreAiurClients[0]!.repo = { owner: 'fixture', name: 'replacement' };
  expect((await ask()).status).toBe(409);
  expect(message).toHaveBeenCalledTimes(1);
});
