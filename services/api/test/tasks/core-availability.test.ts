import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER } from '@ogm/contracts';
import { expect, it } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const commandId = 'dec_0000000000000004';
const repo = { owner: 'fixture', name: 'core' };
const at = '2026-12-16T10:00:00.000Z';
const decision = {
  decision_id: commandId,
  version: 1,
  ticket: { identifier: '12' },
  kind: 'command',
  authority: 'human_required',
  blocking: false,
  reversibility: 'reversible',
  question: 'Which option?',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${CREATOR_TEXT_ONLY_MARKER}` },
  answer: null,
  active_answer: null,
  created_at: at,
  decision_status: 'open',
} as Decision;

it.each(['unavailable', 'missing'] as const)(
  'keeps PC Tasks when the primary daemon is %s without changing the existing core endpoint',
  async (state) => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = owner;
    installUsers(deps, [
      { kind: 'user', userId: owner, capability: 'creator', platformRole: 'none', email: 'owner@example.test' },
    ]);
    deps.registry.trackerTickets = async (_repo, status) => ({
      stale: false,
      tickets:
        status === 'open'
          ? [
              {
                ticket: '12',
                title: 'Ticket',
                labels: [],
                closedAt: null,
                updatedAt: at,
                outcome: 'Closed',
                url: 'https://example.test/12',
              },
            ]
          : [],
    });
    const pc = { decisions: async () => [decision] } as unknown as AiurClient;
    const core = {
      decisions: async () => {
        throw new Error('offline');
      },
    } as unknown as AiurClient;
    deps.registry.coreAiurClients = [
      ...(state === 'unavailable' ? [{ id: 'core' as const, client: core, repo }] : []),
      { id: 'pc', client: pc, repo },
    ];
    const { app } = await makeApp(deps);
    const headers = asUser(owner);
    expect((await app.request('/api/v1/me/core-commands', { headers })).status).toBe(
      state === 'unavailable' ? 502 : 503,
    );
    const response = await app.request('/api/v1/me/tasks', { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      incomplete: true,
      tasks: [
        { identity: { source: 'core', daemon: 'pc', repo: 'fixture/core', ticket: '12', command_id: commandId } },
      ],
    });
  },
);
