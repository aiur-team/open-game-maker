import type { AiurClient, Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, CREATOR_TEXT_ONLY_MARKER, decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { postRound } from '../../src/review-rounds/store.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const other = 'u_70000000-0000-4000-8000-000000000002';
const game = 'g_70000000-0000-4000-8000-000000000001';
const foreign = 'g_70000000-0000-4000-8000-000000000002';
const at = '2026-12-16T10:00:00.000Z';
const id = (suffix: number) => `dec_${suffix.toString(16).padStart(16, '0')}`;

function decision(n: number, ticket: string, status = 'open'): Decision {
  return {
    decision_id: id(n),
    version: 1,
    ticket: { identifier: ticket },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: `Question ${n}?`,
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    recommendation: { option_id: 'a' },
    context: {
      short_summary: `Question ${n}`,
      long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${CREATOR_TEXT_ONLY_MARKER}`,
    },
    answer: null,
    active_answer: null,
    created_at: at,
    decision_status: status,
  } as Decision;
}

async function setup() {
  const deps = makeDeps();
  deps.config.instanceOwnerId = owner;
  deps.config.coreRepo = { owner: 'fixture', name: 'core' };
  for (const [gameId, ownerId, slug] of [
    [game, owner, 'home'],
    [foreign, other, 'foreign'],
  ] as const) {
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId,
        title: slug,
        slug,
        githubOwner: 'fixture',
        githubRepo: slug,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: at,
      })
      .run();
    deps.db
      .insert(schema.gameDaemons)
      .values({
        slug,
        repo: `fixture/${slug}`,
        checkoutPath: '/tmp/fixture',
        unit: slug,
        envFile: '/tmp/fixture.env',
        port: slug === 'home' ? 10001 : 10002,
        status: 'running',
        createdAt: at,
      })
      .run();
  }
  installUsers(
    deps,
    [owner, other].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: 'none' as const,
      capability: 'creator' as const,
      email: `${userId}@example.test`,
    })),
  );
  const openTickets: Record<string, string[]> = { home: ['12'], foreign: ['12'], core: ['12'] };
  deps.registry.trackerTickets = async (repo, state) => ({
    stale: false,
    tickets: (state === 'open' ? (openTickets[repo.name] ?? []) : []).map((ticket) => ({
      ticket,
      title: 'Ticket',
      labels: repo.name === 'core' ? [] : [`game:${repo.name}`],
      closedAt: null,
      updatedAt: at,
      outcome: 'Closed',
      url: 'https://example.test/issue',
    })),
  });
  const gameDecisions = [decision(1, '12'), decision(2, '13'), decision(3, '12', 'moot')];
  deps.aiurClientForGame = async () => ({ decisions: async () => gameDecisions }) as unknown as AiurClient;
  deps.registry.coreAiurClient = { decisions: async () => [decision(4, '12')] } as unknown as AiurClient;
  const { app } = await makeApp(deps);
  const read = () => app.request('/api/v1/me/tasks', { headers: asUser(owner) });
  return { deps, app, read, openTickets, gameDecisions };
}

describe('live tasks feed', () => {
  it('only returns actual open commands on open tickets, scoped by repository and game', async () => {
    const { read, openTickets } = await setup();
    const first = await read();
    expect(first.status).toBe(200);
    const page = (await first.json()) as {
      tasks: { identity: { repo: string; ticket: string; command_id: string; source: string } }[];
    };
    expect(page.tasks.map(({ identity }) => identity)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'game', repo: 'fixture/home', ticket: '12', command_id: id(1) }),
        expect.objectContaining({ source: 'core', repo: 'fixture/core', ticket: '12', command_id: id(4) }),
      ]),
    );
    expect(page.tasks).toHaveLength(2);
    openTickets.home = [];
    const second = (await (await read()).json()) as typeof page;
    expect(second.tasks.map(({ identity }) => identity.command_id)).toEqual([id(4)]);
  });

  it.each(['moot', 'answered', 'expired'])('removes a %s Command while its ticket remains open', async (status) => {
    const { read, gameDecisions } = await setup();
    type Page = { tasks: { identity: { command_id: string } }[] };
    const ids = async () => ((await (await read()).json()) as Page).tasks.map(({ identity }) => identity.command_id);
    expect(await ids()).toContain(id(1));
    gameDecisions[0] = decision(1, '12', status);
    expect(await ids()).toEqual([id(4)]);
  });

  it('denies anonymous and non-owner callers', async () => {
    const { deps } = await setup();
    const { app } = await makeApp(deps);
    expect((await app.request('/api/v1/me/tasks')).status).toBe(401);
    expect((await app.request('/api/v1/me/tasks', { headers: asUser(other) })).status).toBe(403);
  });
});

describe('task eligibility', () => {
  it('attaches a usable voice session to each eligible question', async () => {
    // A minute after the questions were asked: older ones show as cards rather than wait for voice (#4919).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(at) + 60_000);
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { deps, app, read, gameDecisions } = await setup();
    Object.assign(deps.config, { voiceTokenSecret: 'v'.repeat(32), voiceWsUrl: 'wss://voice.example.test' });
    deps.config.voiceQuestionsAt = 2;
    gameDecisions.push(decision(5, '12'));
    const page = (await (await read()).json()) as {
      tasks: {
        identity: { source: string; command_id: string };
        question_session?: { game_id: string; count: number; snapshot: string };
      }[];
    };
    const questions = page.tasks.filter(({ identity }) => identity.source === 'game');
    expect(questions.map(({ identity }) => identity.command_id).sort()).toEqual([id(1), id(5)]);
    const session = questions[0]?.question_session;
    expect(session).toMatchObject({ game_id: game, count: 2, snapshot: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(questions[1]?.question_session).toEqual(session);
    const dismissal = await app.request(`/api/v1/games/${game}/question-session/dismiss`, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({ snapshot: session?.snapshot }),
    });
    expect(dismissal.status).toBe(200);
  });

  it('keeps questions individually actionable when voice is unavailable', async () => {
    const { read, gameDecisions } = await setup();
    gameDecisions.push(decision(5, '12'));
    const page = (await (await read()).json()) as {
      tasks: { identity: { source: string; command_id: string }; question_session?: unknown }[];
    };
    const questions = page.tasks.filter(({ identity }) => identity.source === 'game');
    expect(questions.map(({ identity }) => identity.command_id).sort()).toEqual([id(1), id(5)]);
    expect(questions.every((task) => task.question_session === undefined)).toBe(true);
  });

  it('includes pending live Commands and excludes pending Commands with an active answer', async () => {
    const { read, gameDecisions } = await setup();
    gameDecisions.push(decision(6, '12', 'pending'));
    gameDecisions.push({
      ...decision(7, '12', 'pending'),
      active_answer: { option_id: 'a' } as Decision['active_answer'],
    });
    const page = (await (await read()).json()) as { tasks: { identity: { command_id: string } }[] };
    expect(page.tasks.map(({ identity }) => identity.command_id)).toContain(id(6));
    expect(page.tasks.map(({ identity }) => identity.command_id)).not.toContain(id(7));
  });
});

describe('task identities and access', () => {
  it('keeps equal Command IDs on different core daemons separate', async () => {
    const { deps } = await setup();
    const client = { decisions: async () => [decision(4, '12')] } as unknown as AiurClient;
    deps.registry.coreAiurClients = [
      { id: 'core', client, repo: { owner: 'fixture', name: 'core' } },
      { id: 'pc', client, repo: { owner: 'fixture', name: 'core' } },
    ];
    const { app } = await makeApp(deps);
    const page = (await (await app.request('/api/v1/me/tasks', { headers: asUser(owner) })).json()) as {
      tasks: { identity: { source: string; daemon: string; command_id: string } }[];
    };
    expect(
      page.tasks
        .filter(({ identity }) => identity.source === 'core')
        .map(({ identity }) => identity.daemon)
        .sort(),
    ).toEqual(['core', 'pc']);
  });

  it('requires a fresh sign-in for the instance owner', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = owner;
    deps.registry.principalResolvers.push(async () => ({
      kind: 'user',
      userId: owner,
      capability: 'creator',
      platformRole: 'none',
    }));
    const { app } = await makeApp(deps);
    expect((await app.request('/api/v1/me/tasks')).status).toBe(401);
  });

  it('keeps an authenticated linked round even when its Command options lack media', async () => {
    const { deps, read, gameDecisions } = await setup();
    postRound(deps.db, {
      id: 'round-5',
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
    gameDecisions.push({
      ...decision(5, '12'),
      context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${decisionKeyMarker('round-5')}` },
      options: [
        { id: 'approved', label: 'Looks right' },
        { id: 'needs_work', label: 'Needs work' },
      ],
    });
    const page = (await (await read()).json()) as { tasks: { identity: { command_id: string } }[] };
    expect(page.tasks.some(({ identity }) => identity.command_id === id(5))).toBe(true);
    expect(deps.db.select().from(schema.reviewTaskLinks).all()).toEqual([
      expect.objectContaining({ itemId: 'round-5', ticket: '12', commandId: id(5) }),
    ]);
  });

  it('marks the feed incomplete when the ticket tracker is stale', async () => {
    const { deps } = await setup();
    deps.registry.trackerTickets = async () => ({ stale: true, tickets: [] });
    const { app } = await makeApp(deps);
    const response = await app.request('/api/v1/me/tasks', { headers: asUser(owner) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tasks: [], incomplete: true });
  });
});
