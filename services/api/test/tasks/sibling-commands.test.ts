import { execFileSync } from 'node:child_process';
import { AiurHttpError, type AiurClient, type Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, decisionKeyMarker } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createPreview } from '../../src/previews/store.js';
import { getChatRow, insertChatRow, parseCommand } from '../../src/build-chat/store.js';
import { listReviews } from '../../src/reviews/store.js';
import { reconcileReviewDeliveries } from '../../src/commands/review-delivery.js';
import { syncCommandVerdicts } from '../../src/review-rounds/command-verdicts.js';
import { reconcileTaskRetirements } from '../../src/review-rounds/task-retirement.js';
import { answerRound, getRound, postRound } from '../../src/review-rounds/store.js';
import { builtFiles } from '../builds/fixtures.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';

const owner = 'u_70000000-0000-4000-8000-000000000001';
const outsider = 'u_70000000-0000-4000-8000-000000000002';
const game = 'g_70000000-0000-4000-8000-000000000001';
const first = 'dec_0000000000000001';
const second = 'dec_0000000000000002';
const at = '2026-12-16T10:00:00.000Z';

function decision(id: string): Decision {
  return {
    decision_id: id,
    version: 1,
    ticket: { identifier: '12' },
    kind: 'command',
    authority: 'human_required',
    blocking: false,
    reversibility: 'reversible',
    question: 'Does this look right?',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
    context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n${decisionKeyMarker('round')}` },
    answer: null,
    active_answer: null,
    created_at: id === first ? at : '2026-12-16T10:01:00.000Z',
    decision_status: 'open',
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
  installUsers(
    deps,
    [owner, outsider].map((userId) => ({
      kind: 'user' as const,
      userId,
      platformRole: 'none' as const,
      capability: 'creator' as const,
      email: `${userId}@example.test`,
    })),
  );
  const ticket = {
    ticket: '12',
    title: 'Ticket',
    labels: ['game:home'],
    closedAt: null,
    updatedAt: at,
    outcome: 'Closed',
    url: 'https://example.test/issue',
  };
  deps.registry.trackerTickets = async (_repo, state) => ({ stale: false, tickets: state === 'open' ? [ticket] : [] });
  deps.registry.trackerTicket = async () => ticket;
  deps.registry.reviewLabels = async () => [];
  deps.registry.reviewHold = async () => false;
  const decisions = [decision(first), decision(second)];
  const message = vi.fn(async () => ({}));
  const answerAsCreator = vi.fn(async (id: string, body: { option?: string; response?: string }) => {
    const item = decisions.find((candidate) => candidate.decision_id === id)!;
    item.answer = {
      actor: { kind: 'operator', id: owner },
      option_id: body.option,
      custom_response: body.response,
    } as Decision['answer'];
    item.decision_status = 'answered';
  });
  const client = {
    decisions: async () => decisions,
    decision: async (id: string) => decisions.find((item) => item.decision_id === id),
    answerAsCreator,
    message,
  } as unknown as AiurClient;
  deps.aiurClientForGame = async () => client;
  const { app } = await makeApp(deps);
  const tasks = async () =>
    (
      (await (await app.request('/api/v1/me/tasks', { headers: asUser(owner) })).json()) as {
        tasks: { identity: { command_id: string } }[];
      }
    ).tasks.map(({ identity }) => identity.command_id);
  const answer = (id: string, option = 'needs_work') =>
    app.request(`/api/v1/games/${game}/commands/${id}/answer`, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, option_id: option, review: { likes: [option], dislikes: [] } }),
    });
  return { deps, app, client, decisions, message, answerAsCreator, tasks, answer };
}

function round(deps: ReturnType<typeof makeDeps>, media = '[]') {
  return postRound(deps.db, {
    id: 'round',
    gameId: game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '12',
    sha: 'a'.repeat(40),
    media,
    postedAt: at,
  });
}

it('keeps a live sibling after the round verdict and sends its own feedback once', async () => {
  const { deps, tasks, answer, message } = await setup();
  round(deps);
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'command', at });
  deps.db
    .insert(schema.reviewTaskRetirements)
    .values({
      id: 'retired',
      gameId: game,
      kind: 'round',
      itemId: 'round',
      repo: 'fixture/home',
      ticket: '12',
      reason: 'command_finished',
      retiredAt: at,
    })
    .run();
  expect(await tasks()).toContain(second);
  expect(
    deps.db.select().from(schema.reviewTaskRetirements).where(eq(schema.reviewTaskRetirements.id, 'retired')).get()
      ?.restoredAt,
  ).toBeTruthy();
  expect((await answer(second)).status).toBe(200);
  expect((await answer(second)).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  expect(message).toHaveBeenCalledWith(
    '12',
    expect.stringContaining('Needs work'),
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'approved', notes: null });
  expect(await tasks()).not.toContain(second);
});

it('delivers a linked binary Command answered without a review map', async () => {
  const { deps, app, message } = await setup();
  round(deps);
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'command', at });
  const send = () =>
    app.request(`/api/v1/games/${game}/commands/${second}/answer`, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, option_id: 'needs_work' }),
    });
  expect((await send()).status).toBe(200);
  expect((await send()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  const plain = await setup();
  plain.decisions[1]!.context = { long_context_markdown: CREATOR_AUDIENCE_MARKER };
  expect(
    (
      await plain.app.request(`/api/v1/games/${game}/commands/${second}/answer`, {
        method: 'POST',
        headers: { ...asUser(owner), 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, option_id: 'needs_work' }),
      })
    ).status,
  ).toBe(200);
  expect(plain.message).not.toHaveBeenCalled();
});

it('retains independent delivery when two sibling answers race before the verdict sync', async () => {
  const { deps, client, decisions, answer, message } = await setup();
  round(deps);
  const results = await Promise.all([answer(first, 'approved'), answer(second)]);
  expect(results.map((response) => response.status)).toEqual([200, 200]);
  expect(message).toHaveBeenCalledTimes(1);
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => at,
    () => {},
  );
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'approved', verdictSource: 'command' });
  expect(decisions.every((item) => item.decision_status === 'answered')).toBe(true);
});

it('delivers the reserved Command feedback if a standalone verdict wins during its answer', async () => {
  const { deps, decisions, answer, answerAsCreator, message } = await setup();
  round(deps);
  let started!: () => void;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    started = resolve;
  });
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  answerAsCreator.mockImplementationOnce(async (id, body) => {
    started();
    await barrier;
    const item = decisions.find((candidate) => candidate.decision_id === id)!;
    item.answer = {
      actor: { kind: 'operator', id: owner },
      option_id: body.option,
      custom_response: body.response,
    } as Decision['answer'];
    item.decision_status = 'answered';
  });
  const response = answer(first);
  await waiting;
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'preview', at });
  release();
  expect((await response).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  await reconcileReviewDeliveries(deps);
  expect(message).toHaveBeenCalledTimes(1);
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'approved' });
});

it('retains a fallback until the exact Command owns the shared verdict', async () => {
  const { deps, client, answer, message } = await setup();
  round(deps);
  expect((await answer(first, 'approved')).status).toBe(200);
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .filter(({ key }) => key.startsWith('command:review-delivery:')),
  ).toHaveLength(1);
  expect(message).not.toHaveBeenCalled();
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => at,
    () => {},
  );
  await reconcileReviewDeliveries(deps);
  expect(message).not.toHaveBeenCalled();
  expect(
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .filter(({ key }) => key.startsWith('command:review-delivery:')),
  ).toHaveLength(0);
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'approved' });
});

it('retries an accepted owner answer after its response is lost and another verdict wins', async () => {
  const { deps, decisions, answer, answerAsCreator, message } = await setup();
  round(deps);
  answerAsCreator.mockImplementationOnce(async (id, body) => {
    const item = decisions.find((candidate) => candidate.decision_id === id)!;
    item.answer = {
      actor: { kind: 'operator', id: owner },
      option_id: body.option,
      custom_response: body.response,
    } as Decision['answer'];
    item.decision_status = 'answered';
    throw new Error('response lost');
  });
  expect((await answer(first)).status).toBe(502);
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'preview', at });
  await reconcileReviewDeliveries(deps);
  await reconcileReviewDeliveries(deps);
  expect(message).toHaveBeenCalledTimes(1);
});

it('releases the shared verdict after a definitive answer failure', async () => {
  const { deps, client, answer, answerAsCreator, message, tasks } = await setup();
  round(deps);
  answerAsCreator.mockRejectedValueOnce(new AiurHttpError(400, 'invalid_answer'));
  expect((await answer(first, 'approved')).status).toBe(502);
  expect((await answer(second)).status).toBe(200);
  expect(message).not.toHaveBeenCalled();
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => at,
    () => {},
  );
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'needs_work' });
  expect(await tasks()).toContain(first);
});

it('drops only a confirmed-open conflict fallback and retains uncertain or answered ones', async () => {
  const queued = (deps: ReturnType<typeof makeDeps>) =>
    deps.db
      .select()
      .from(schema.appMeta)
      .all()
      .filter(({ key }) => key.startsWith('command:review-delivery:'));
  const open = await setup();
  round(open.deps);
  open.answerAsCreator.mockRejectedValueOnce(new AiurHttpError(409, 'version_conflict'));
  expect((await open.answer(first)).status).toBe(409);
  expect(queued(open.deps)).toEqual([]);

  const uncertain = await setup();
  round(uncertain.deps);
  vi.spyOn(uncertain.client, 'decision')
    .mockImplementationOnce(async () => uncertain.decisions[0]!)
    .mockRejectedValueOnce(new Error('unavailable'));
  uncertain.answerAsCreator.mockRejectedValueOnce(new AiurHttpError(409, 'version_conflict'));
  expect((await uncertain.answer(first)).status).toBe(409);
  expect(queued(uncertain.deps)).toHaveLength(1);

  const answered = await setup();
  round(answered.deps);
  answered.answerAsCreator.mockImplementationOnce(async (id, body) => {
    const item = answered.decisions.find((decision) => decision.decision_id === id)!;
    item.answer = {
      actor: { kind: 'operator', id: owner },
      option_id: body.option,
      custom_response: body.response,
    } as Decision['answer'];
    item.decision_status = 'answered';
    throw new AiurHttpError(409, 'already_answered');
  });
  expect((await answered.answer(first)).status).toBe(409);
  expect(queued(answered.deps)).toHaveLength(1);
  answerRound(answered.deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'preview', at });
  await reconcileReviewDeliveries(answered.deps);
  expect(answered.message).toHaveBeenCalledTimes(1);
});

it('delivers a linked job Command without changing its chat or ledger retry behavior', async () => {
  const { deps, app, client, message, tasks } = await setup();
  const jobId = 'j_70000000-0000-4000-8000-000000000001';
  const rowId = '01JBX2Q7M3K8V5N4R6T9W0YZAB';
  deps.db
    .insert(schema.jobs)
    .values({
      id: jobId,
      gameId: game,
      branchId: 'main',
      creatorId: owner,
      kind: 'feature',
      complexity: 2,
      state: 'running',
      start: 'now',
      slot: 'edit',
      aiurIssueNumber: 12,
      aiurRepo: 'fixture/home',
      plan: JSON.stringify({
        title: 'Job',
        summary: 'Test',
        scope: { included: [], excluded: [] },
        targetControls: [],
        tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['works'] }],
      }),
      reservation: JSON.stringify({ amountMicroUsd: 1, sizeClass: 'small', confidence: 'high' }),
      hardCapMicroUsd: 1,
      idempotencyKey: 'job',
      createdAt: at,
      updatedAt: at,
    })
    .run();
  const job = {
    jobId,
    gameId: game,
    ownerId: owner,
    kind: 'feature' as const,
    state: 'running' as const,
    aiur: { daemonSlug: 'home', ticket: '12' },
  };
  deps.registry.chatJobs = { get: async (id) => (id === jobId ? job : null), active: async () => [job] };
  deps.registry.aiurClientFor = async () => client;
  insertChatRow(deps.sqlite, {
    id: rowId,
    jobId,
    actor: 'agent',
    kind: 'command',
    at,
    command: {
      command_id: rowId,
      decision_id: second,
      version: 1,
      question: 'Does this look right?',
      options: [
        { id: 'approved', label: 'Looks right' },
        { id: 'needs_work', label: 'Needs work' },
      ],
      choice_kind: 'media',
      status: 'open',
    },
  });
  round(deps);
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'command', at });
  expect(await tasks()).toContain(second);
  const answerJob = () =>
    app.request(`/api/v1/jobs/${jobId}/commands/${rowId}/answer`, {
      method: 'POST',
      headers: { ...asUser(owner), 'content-type': 'application/json' },
      body: JSON.stringify({
        option_id: 'needs_work',
        review: { likes: ['needs_work'], dislikes: [], reReview: false },
      }),
    });
  expect((await answerJob()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  expect(parseCommand(getChatRow(deps.sqlite, rowId)!)).toMatchObject({ status: 'answered', option_id: 'needs_work' });
  expect(listReviews(deps.db, game)).toHaveLength(1);
  expect((await answerJob()).status).toBe(200);
  expect(message).toHaveBeenCalledTimes(1);
  expect(listReviews(deps.db, game)).toHaveLength(1);
  expect(getRound(deps.db, game, 'round')).toMatchObject({ verdict: 'approved' });
});

it('discovers and retires a terminal linked Command before the first Tasks read', async () => {
  const { deps, client, decisions } = await setup();
  round(deps);
  decisions.splice(1);
  decisions[0]!.decision_status = 'moot';
  await syncCommandVerdicts(
    deps.db,
    async () => client,
    () => at,
    () => {},
  );
  expect(deps.db.select().from(schema.reviewTaskLinks).all()).toMatchObject([
    { gameId: game, itemId: 'round', repo: 'fixture/home', ticket: '12', daemon: 'home', commandId: first },
  ]);
  await reconcileTaskRetirements(deps);
  expect(deps.db.select().from(schema.reviewTaskRetirements).all()).toMatchObject([
    { itemId: 'round', reason: 'command_finished', restoredAt: null },
  ]);
});

it('returns only the exact historical preview for a verified live task', async () => {
  const { deps, app, decisions } = await setup();
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', builtFiles(), '.']);
  const preview = await createPreview(deps, game, '12', 'a'.repeat(40), archive);
  round(deps, JSON.stringify([{ kind: 'build', ref: preview.buildId }]));
  answerRound(deps.db, game, 'round', { verdict: 'approved', notes: null, source: 'command', at });
  await createPreview(deps, game, '12', 'b'.repeat(40), archive);
  const path = `/api/v1/games/${game}/previews/12/${preview.buildId}/task?commandId=${second}`;
  const response = await app.request(path, { headers: asUser(owner) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ preview: { ticket: '12', buildId: preview.buildId } });
  expect((await app.request(path, { headers: asUser(outsider) })).status).toBe(403);
  expect((await app.request(path.replace('/12/', '/13/'), { headers: asUser(owner) })).status).toBe(404);
  expect((await app.request(path.replace(second, 'dec_0000000000000003'), { headers: asUser(owner) })).status).toBe(
    404,
  );
  deps.config.allowLegacyFrameAssets = true;
  const legacy = (await (await app.request(path, { headers: asUser(owner) })).json()) as {
    preview: { accessId: string };
  };
  expect(legacy.preview.accessId).toMatch(/^pv-/u);
  expect(legacy.preview.accessId).not.toBe(preview.accessId);
  decisions[1]!.decision_status = 'moot';
  expect((await app.request(path, { headers: asUser(owner) })).status).toBe(404);
});
