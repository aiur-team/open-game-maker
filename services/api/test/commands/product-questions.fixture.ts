import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { afterEach, beforeEach, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

// Two games, one creator and an Aiur stand-in, shared by the product-question tests.
export const ids = {
  user: 'u_71000000-0000-4000-8000-000000000001',
  blobs: 'g_71000000-0000-4000-8000-000000000001',
  castle: 'g_71000000-0000-4000-8000-000000000002',
  job: 'j_71000000-0000-4000-8000-000000000001',
};
export const AT = '2026-11-09T10:00:00.000Z';
export const QUESTION = `${CREATOR_AUDIENCE_MARKER}\n${CREATOR_TEXT_ONLY_MARKER}\n<!-- gm-choice-kind:media -->`;

export function seed() {
  const deps = makeDeps();
  deps.config.instanceOwnerId = ids.user;
  // Product questions queue only where they can be asked: the voice host is configured.
  Object.assign(deps.config, { voiceTokenSecret: 'v'.repeat(32), voiceWsUrl: 'wss://voice.example.test' });
  for (const [id, title] of [
    [ids.blobs, 'Blobs'],
    [ids.castle, 'Castle'],
  ] as const) {
    deps.db
      .insert(schema.games)
      .values({
        id,
        ownerId: ids.user,
        title,
        slug: title.toLowerCase(),
        githubOwner: 'fixture',
        githubRepo: title.toLowerCase(),
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  }
  installUsers(deps, [
    {
      kind: 'user' as const,
      userId: ids.user,
      platformRole: 'none' as const,
      capability: 'creator' as const,
      email: 'creator@example.test',
    },
  ]);
  deps.registry.trackerTickets = async (repo) => ({
    stale: false,
    tickets: [
      {
        ticket: '12',
        title: 'Ticket',
        labels: [`game:${repo.name}`],
        closedAt: null,
        updatedAt: AT,
        outcome: 'Closed',
        url: 'https://example.test/issue',
      },
    ],
  });
  return deps;
}

export const decision = (id: string, markdown: string, overrides: Partial<Decision> = {}): Decision => ({
  decision_id: id,
  version: 1,
  ticket: { identifier: '12' },
  kind: 'command',
  authority: 'human_required',
  blocking: true,
  reversibility: 'reversible',
  question: `Question ${id}?`,
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  recommendation: { option_id: 'a' },
  context: { short_summary: `Topic ${id}`, long_context_markdown: markdown },
  answer: null,
  active_answer: null,
  created_at: AT,
  decision_status: 'open',
  ...overrides,
});

export const questions = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => decision(`${prefix}${index}`, QUESTION));

export function serveAiur(deps: ReturnType<typeof makeDeps>, byGame: Record<string, Decision[]>) {
  deps.aiurClientForGame = async (gameId: string) =>
    ({ decisions: async () => byGame[gameId] ?? [] }) as unknown as AiurClient;
}

export type Page = { commands: Array<{ decision_id: string }>; question_sessions?: unknown[] };

export async function read(deps: ReturnType<typeof makeDeps>, path: string): Promise<Page> {
  const { app } = await makeApp(deps);
  return (await (await app.request(`/api/v1${path}`, { headers: asUser(ids.user) })).json()) as Page;
}

/** Call at a test file's top: the clock reads a minute after the questions were asked, unless a test moves it. */
export function aMinuteAfterAsking() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(AT) + 60_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
