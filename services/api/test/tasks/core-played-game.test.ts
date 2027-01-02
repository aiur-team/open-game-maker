import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER, playableMarker, type GameCommand } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const other = 'u_70000000-0000-4000-8000-000000000002';
const repo = { owner: 'fixture', name: 'core' };
const at = '2026-12-16T10:00:00.000Z';
const slice = (game?: string) => ({ scenario: 'speed=slow', seconds: 8, ...(game ? { game } : {}) });
const named = new Map([
  ['own', slice('forest')],
  ['hidden', slice('secret-cellar')],
  ['missing', slice('nowhere')],
  ['none', slice()],
]);
const decision = {
  decision_id: 'dec_0000000000000004',
  version: 1,
  ticket: { identifier: '12' },
  kind: 'command',
  authority: 'human_required',
  blocking: false,
  reversibility: 'reversible',
  question: 'Which speed?',
  options: [...named.keys()].map((id) => ({ id, label: id })),
  context: {
    long_context_markdown: [CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER, playableMarker(named)].join('\n'),
  },
  answer: null,
  active_answer: null,
  created_at: at,
  decision_status: 'open',
} as Decision;

// #5035: a choice of a core request names its game; the server decides who gets it.
it('gives the game of a choice only to someone who may open it, and names no other', async () => {
  const deps = makeDeps();
  deps.config.instanceOwnerId = owner;
  installUsers(
    deps,
    [owner, other].map((userId, index) => ({
      ...{ kind: 'user' as const, userId, capability: 'creator' as const, platformRole: 'none' as const },
      email: `user${index}@example.test`,
    })),
  );
  const game = { visibility: 'private' as const, repoVisibility: 'private' as const, createdAt: at };
  deps.db
    .insert(schema.games)
    .values([
      { ...game, id: 'g_own', ownerId: owner, slug: 'forest', title: 'Forest' },
      { ...game, id: 'g_hidden', ownerId: other, slug: 'secret-cellar', title: 'Cellar' },
    ])
    .run();
  const ticket = { ticket: '12', title: 'Ticket', labels: [], closedAt: null, updatedAt: at, outcome: 'Closed' };
  deps.registry.trackerTickets = async (_repo, status) => ({
    stale: false,
    tickets: status === 'open' ? [{ ...ticket, url: 'https://example.test/12' }] : [],
  });
  const client = { decisions: async () => [decision] } as unknown as AiurClient;
  deps.registry.coreAiurClients = [{ id: 'core', client, repo }];
  const { app } = await makeApp(deps);
  const ask = async (path: string) => (await app.request(`/api/v1/me/${path}`, { headers: asUser(owner) })).text();

  const { commands } = JSON.parse(await ask('core-commands')) as { commands: GameCommand[] };
  expect(commands[0]!.options.map(({ id, playable }) => [id, playable])).toEqual([
    ['own', slice('g_own')],
    ['hidden', slice()],
    ['missing', slice()],
    ['none', slice()],
  ]);
  const tasks = await ask('tasks');
  expect(tasks).toContain('"game":"g_own"');
  expect(tasks).not.toContain('secret-cellar');
});
