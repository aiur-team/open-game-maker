import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiurClient, Decision } from '@ogm/aiur-client';
import { schema } from '@ogm/db';

import { createReviewSync } from '../../src/review-rounds/runner.js';
import { createQaAiurClient, withQaAiur } from '../../src/qa/aiur.js';
import type { QaReviewDaemon } from '../../src/qa/daemon.js';
import { QA_DAEMON_TICKET, readQaState } from '../../src/qa/state.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

const QA_EMAIL = 'qa-health-maker@app.example.test';
const b64 = (text: string) => Buffer.from(text).toString('base64');
type QaSession = { userId: string; gameId: string; cookie: { name: string; value: string } };
const MEDIA = { still: b64('qa-still'), clip: b64('qa-clip'), audio: b64('qa-audio') };

// The QA game reaches its recording boundary; any other game would reach a real daemon, which a test has none of.
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function qaApp(maintainer?: string, daemon?: QaReviewDaemon) {
  if (maintainer) vi.stubEnv('OGM_MAINTAINER_EMAILS', maintainer);
  const deps = makeDeps();
  deps.qaReviewDaemon = daemon;
  if (daemon) deps.qaReviewDaemonLease = 'a'.repeat(32);
  const qa = createQaAiurClient(
    deps.db,
    () => deps.blobStore,
    () => deps.qaReviewDaemon,
  );
  const real = async (): Promise<AiurClient> => {
    throw new Error('real aiur reached');
  };
  deps.aiurClientForGame = withQaAiur(deps.db, qa, real);
  const { app } = await makeApp(deps);
  const internal = (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN, ...init.headers },
    });
  const sync = createReviewSync({
    db: deps.db,
    clientForGame: withQaAiur(deps.db, qa, real),
    issues: {} as never,
    log: deps.log,
  });
  return { app, deps, internal, sync, qa };
}

async function session(internal: Awaited<ReturnType<typeof qaApp>>['internal'], email = QA_EMAIL) {
  const response = await internal('/internal/qa/session', { method: 'POST', body: JSON.stringify({ email }) });
  return { response, body: (await response.json()) as QaSession };
}

describe('QA creator account (#859)', () => {
  it('refuses on-demand worker starts at the QA boundary', async () => {
    const deps = makeDeps();
    const qa = createQaAiurClient(deps.db, () => deps.blobStore);
    await expect(
      qa.startAgentConversation({ text: 'test', owner: 'qa', client_request_id: 'qa-start' }),
    ).rejects.toMatchObject({ status: 501, code: 'qa_unsupported' });
  });

  it('keeps daemon model settings outside the QA recording boundary', async () => {
    const deps = makeDeps();
    const daemon = vi.fn();
    const qa = createQaAiurClient(deps.db, () => deps.blobStore, daemon);
    await expect(qa.configuredModelRoutes()).rejects.toMatchObject({ status: 501, code: 'qa_unsupported' });
    expect(daemon).not.toHaveBeenCalled();
  });

  it('signs in a second maker, with no game, beside the first (#5222)', async () => {
    const { app, deps, internal } = await qaApp();
    const first = await session(internal);
    const second = await session(internal, 'qa-health-maker-2@app.example.test');
    expect(second.response.status).toBe(200);
    expect(second.body.gameId).toBeUndefined();
    expect(readQaState(deps.db)?.userId).toBe(first.body.userId);
    for (const { body } of [first, second]) {
      const headers = { cookie: `${body.cookie.name}=${body.cookie.value}` };
      const me = await app.request('/api/v1/me', { headers });
      expect(await me.json()).toMatchObject({ user: { id: body.userId }, platformRole: 'none', capability: 'creator' });
    }
  });

  it('is reachable only with the internal token', async () => {
    const { app } = await qaApp();
    const response = await app.request('/internal/qa/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: QA_EMAIL }),
    });
    expect(response.status).toBe(401);
  });

  it('mints a session that reaches creator routes but no Command without instance ownership', async () => {
    const { app, internal } = await qaApp();
    const { body } = await session(internal);
    const headers = { cookie: `${body.cookie.name}=${body.cookie.value}` };
    expect((await app.request('/api/v1/jobs?state=active', { headers })).status).toBe(200);
    expect((await app.request('/api/v1/me/commands', { headers })).status).toBe(403);
  });

  // The fixture routes write and delete rows in the prod database; a user session or no credential never reaches them.
  it.each([
    ['POST', '/internal/qa/review-fixtures'],
    ['GET', '/internal/qa/review-fixtures/run-1'],
    ['DELETE', '/internal/qa/review-fixtures/run-1'],
    ['DELETE', '/internal/qa/review-fixtures'],
    ['POST', '/internal/qa/review-daemon'],
    ['DELETE', '/internal/qa/review-daemon'],
  ])('refuses %s %s without the internal token', async (method, path) => {
    const { app, internal } = await qaApp();
    const { body } = await session(internal);
    const response = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie: `${body.cookie.name}=${body.cookie.value}` },
      ...(method === 'POST' ? { body: JSON.stringify({ run: 'run-1', media: MEDIA }) } : {}),
    });
    expect(response.status).toBe(401);
  });

  it('signs in a dedicated maker who owns one private game', async () => {
    const { app, deps, internal } = await qaApp();
    const { response, body } = await session(internal);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');

    const me = await app.request('/api/v1/me', { headers: { cookie: `${body.cookie.name}=${body.cookie.value}` } });
    expect(me.status).toBe(200);
    const who = (await me.json()) as { user: { email: string } };
    expect(who.user.email).toBe(QA_EMAIL);

    const game = deps.db.select().from(schema.games).all();
    expect(game).toEqual([
      expect.objectContaining({
        id: body.gameId,
        ownerId: body.userId,
        visibility: 'private',
      }),
    ]);

    // Running it again keeps the account and its game and mints a fresh session.
    const again = await session(internal);
    expect(again.body).toMatchObject({ userId: body.userId, gameId: body.gameId });
    expect(again.body.cookie.value).not.toBe(body.cookie.value);
  });

  it("accepts only the fixed maker address, never one a person holds or a maintainer's", async () => {
    const { deps, internal } = await qaApp();
    expect((await session(internal, 'other-qa@app.example.test')).response.status).toBe(409);
    deps.db
      .insert(schema.allowedUsers)
      .values({ email: QA_EMAIL, role: 'admin', addedBy: 'env', addedAt: '2026-11-01T00:00:00.000Z' })
      .run();
    expect((await session(internal)).response.status).toBe(409);
    expect(readQaState(deps.db)).toBeNull();

    const maintained = await qaApp(QA_EMAIL);
    maintained.deps.db.delete(schema.allowedUsers).run();
    expect((await session(maintained.internal)).response.status).toBe(409);
  });
});

describe('QA account setup that fails midway', () => {
  it('reuses the account on the next run', async () => {
    const { deps, internal } = await qaApp();
    deps.sqlite.exec(
      "CREATE TRIGGER qa_game_fails BEFORE INSERT ON games BEGIN SELECT RAISE(ABORT, 'game store down'); END",
    );
    expect((await session(internal)).response.status).toBe(500);
    expect(readQaState(deps.db)).toBeNull();
    deps.sqlite.exec('DROP TRIGGER qa_game_fails');
    expect((await session(internal)).response.status).toBe(200);
    expect(
      deps.db
        .select()
        .from(schema.user)
        .all()
        .filter((user) => user.email === QA_EMAIL),
    ).toHaveLength(1);
  });
});

describe('QA review fixtures (#859)', () => {
  it('routes the isolated review fixture through its daemon and fails closed when it disappears', async () => {
    const decision: Decision = {
      decision_id: 'dec-real',
      version: 1,
      ticket: { identifier: QA_DAEMON_TICKET },
      kind: 'direction_checkpoint',
      authority: 'supervisor_allowed',
      blocking: false,
      reversibility: 'reversible',
      question: 'QA: which one?',
      options: [
        { id: 'a', label: 'Picture' },
        { id: 'b', label: 'Clip' },
        { id: 'c', label: 'Sound' },
      ],
      context: { short_summary: 'QA review', long_context_markdown: '<!-- gm-audience:creator -->' },
      answer: null,
      active_answer: null,
      created_at: new Date().toISOString(),
      decision_status: 'open',
    };
    const answerAsCreator = vi.fn().mockResolvedValue(undefined);
    const rework = vi.fn().mockResolvedValue(undefined);
    const decisionMedia = vi.fn().mockResolvedValue({ mime: 'image/png', body: new ReadableStream() });
    const client = {
      decisions: vi.fn().mockResolvedValue([decision, { ...decision, decision_id: 'not-qa' }]),
      decision: vi.fn().mockResolvedValue(decision),
      answerAsCreator,
      rework,
      decisionMedia,
      ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
    } as unknown as AiurClient;
    const daemon: QaReviewDaemon = {
      client,
      seed: vi.fn().mockResolvedValue(decision),
      received: vi.fn().mockResolvedValue([{ kind: 'answer', decisionId: 'dec-real', option: 'b' }]),
      stop: vi.fn().mockResolvedValue(undefined),
    };
    const { app, deps, internal, sync, qa } = await qaApp(undefined, daemon);
    const { body } = await session(internal);
    deps.config.instanceOwnerId = body.userId;
    const cookie = { cookie: `${body.cookie.name}=${body.cookie.value}` };
    const seeded = await internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'daemon-run', media: MEDIA, daemonLease: 'a'.repeat(32) }),
    });
    expect(seeded.status).toBe(201);
    const fixture = (await seeded.json()) as { gameId: string; roundId: string; decisionId: string };
    expect(fixture.decisionId).toBe('dec-real');
    expect((await qa.decisions()).map((item) => item.decision_id)).toEqual(['dec-real']);
    const signal = new AbortController().signal;
    await qa.decisionMedia('dec-real', 'media-id', signal);
    expect(decisionMedia).toHaveBeenCalledWith('dec-real', 'media-id', signal);

    const picked = await app.request(`/api/v1/games/${fixture.gameId}/commands/${fixture.decisionId}/answer`, {
      method: 'POST',
      headers: { ...cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ option_id: 'b', version: 1 }),
    });
    expect(picked.status).toBe(200);
    expect(answerAsCreator).toHaveBeenCalledWith(
      'dec-real',
      expect.objectContaining({ ticket: QA_DAEMON_TICKET, option: 'b' }),
    );

    const answered = await app.request(`/api/v1/games/${fixture.gameId}/review-rounds/${fixture.roundId}/answer`, {
      method: 'POST',
      headers: { ...cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ verdict: 'needs_work', note: 'QA note' }),
    });
    expect(answered.status).toBe(200);
    await sync();
    expect(rework).toHaveBeenCalledWith(
      QA_DAEMON_TICKET,
      expect.stringContaining('QA note'),
      expect.stringMatching(/^review-round:/),
    );
    const report = await internal('/internal/qa/review-fixtures/daemon-run');
    expect(await report.json()).toMatchObject({ received: [{ kind: 'answer', decisionId: 'dec-real' }] });
    expect(daemon.received).toHaveBeenCalledWith('daemon-run', 'dec-real', fixture.gameId, fixture.roundId, true);

    delete deps.qaReviewDaemon;
    await expect(qa.rework(QA_DAEMON_TICKET, 'QA note', 'key')).rejects.toMatchObject({ status: 503 });
    expect((await internal('/internal/qa/review-fixtures/daemon-run')).status).toBe(503);
    const missing = await internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'after-restart', media: MEDIA, daemonLease: 'a'.repeat(32) }),
    });
    expect(missing.status).toBe(409);
    expect((await internal('/internal/qa/review-fixtures', { method: 'DELETE' })).status).toBe(409);
    expect((await internal('/internal/qa/review-fixtures/daemon-run', { method: 'DELETE' })).status).toBe(409);
    expect(
      (
        await internal('/internal/qa/review-fixtures/daemon-run', {
          method: 'DELETE',
          headers: { 'x-ogm-qa-daemon-lease': 'a'.repeat(32) },
        })
      ).status,
    ).toBe(200);
    expect(readQaState(deps.db)?.daemonDecisions).toEqual({});

    // A stop during the asynchronous blob writes must not leave a new round after cleanup.
    deps.qaReviewDaemon = daemon;
    const put = deps.blobStore.put.bind(deps.blobStore);
    let unblock!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.spyOn(deps.blobStore, 'put').mockImplementation(async (...args) => {
      started();
      await gate;
      return put(...args);
    });
    const pending = internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'during-stop', media: MEDIA, daemonLease: 'a'.repeat(32) }),
    });
    await writing;
    deps.qaReviewDaemonLease = '';
    unblock();
    expect((await pending).status).toBe(503);
    expect((await internal('/internal/qa/review-fixtures/during-stop')).status).toBe(404);
  });

  it('does not insert a recorder fixture if a daemon starts during blob writes', async () => {
    const { deps, internal } = await qaApp();
    await session(internal);
    const put = deps.blobStore.put.bind(deps.blobStore);
    let unblock!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.spyOn(deps.blobStore, 'put').mockImplementation(async (...args) => {
      started();
      await gate;
      return put(...args);
    });
    const pending = internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'before-start', media: MEDIA }),
    });
    await writing;
    deps.qaReviewDaemonLease = 'a'.repeat(32);
    unblock();
    expect((await pending).status).toBe(409);
    expect((await internal('/internal/qa/review-fixtures/before-start')).status).toBe(404);
  });

  it("carry the creator's round and Command verdicts through the real routes to the QA aiur boundary", async () => {
    const { app, deps, internal, sync } = await qaApp();
    const { body } = await session(internal);
    expect(
      (await app.request('/api/v1/me/commands', { headers: { cookie: `${body.cookie.name}=${body.cookie.value}` } }))
        .status,
    ).toBe(403);
    deps.config.instanceOwnerId = body.userId;
    const cookie = { cookie: `${body.cookie.name}=${body.cookie.value}` };
    const json = { ...cookie, 'content-type': 'application/json' };

    const seeded = await internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'run-1', media: MEDIA }),
    });
    expect(seeded.status).toBe(201);
    const { gameId, roundId, decisionId, options } = (await seeded.json()) as {
      gameId: string;
      roundId: string;
      decisionId: string;
      options: number;
    };
    expect(gameId).toBe(body.gameId);

    // The deck's two sources show the round with its three media and the Command with A-C.
    const rounds = (await (await app.request(`/api/v1/games/${gameId}/review-rounds`, { headers: cookie })).json()) as {
      rounds: { id: string; media: { kind: string }[] }[];
    };
    expect(rounds.rounds.map((round) => [round.id, round.media.map((item) => item.kind)])).toEqual([
      [roundId, ['still', 'clip', 'audio']],
    ]);
    const commands = (await (await app.request('/api/v1/me/commands', { headers: cookie })).json()) as {
      commands: { decision_id: string; version: number; options: { id: string; media?: unknown; audio?: unknown }[] }[];
    };
    const command = commands.commands.find((item) => item.decision_id === decisionId)!;
    expect(command.options.map((option) => option.id)).toEqual(['a', 'b', 'c']);
    // The E2E counts the options on screen against this, so a deck that drops one fails it (#863).
    expect(options).toBe(command.options.length);
    expect(command.options.every((option) => option.media ?? option.audio)).toBe(true);

    // The creator asks for changes on the round and picks B on the Command.
    const answered = await app.request(`/api/v1/games/${gameId}/review-rounds/${roundId}/answer`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ verdict: 'needs_work', note: 'QA note' }),
    });
    expect(answered.status).toBe(200);
    const picked = await app.request(`/api/v1/games/${gameId}/commands/${decisionId}/answer`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ option_id: 'b', version: command.version }),
    });
    expect(picked.status).toBe(200);

    // The review runner delivers the round's verdict; the status the deck polls reads "sent".
    await sync();
    const status = await app.request(`/api/v1/games/${gameId}/review-rounds/${roundId}/status`, { headers: cookie });
    expect(await status.json()).toMatchObject({ status: 'sent' });

    const report = (await (await internal('/internal/qa/review-fixtures/run-1')).json()) as {
      round: Record<string, unknown>;
      received: Record<string, unknown>[];
    };
    expect(report.round).toMatchObject({ verdict: 'needs_work', notes: 'QA note', dispatch: 'delivered' });
    expect(report.received).toEqual([
      expect.objectContaining({ kind: 'answer', decisionId, option: 'b' }),
      expect.objectContaining({
        kind: 'rework',
        key: expect.stringMatching(/^review-round:[a-f0-9]{64}$/u),
        reason: expect.stringContaining('QA note'),
      }),
    ]);

    // The Command left the inbox once answered, and cleanup removes the run.
    const after = (await (await app.request('/api/v1/me/commands', { headers: cookie })).json()) as {
      commands: unknown[];
    };
    expect(after.commands).toEqual([]);
    expect((await internal('/internal/qa/review-fixtures/run-1', { method: 'DELETE' })).status).toBe(200);
    expect((await internal('/internal/qa/review-fixtures/run-1')).status).toBe(404);
  });

  it('clears every run, so a run that died midway leaves nothing ahead of the next', async () => {
    const { app, deps, internal } = await qaApp();
    const { body } = await session(internal);
    deps.config.instanceOwnerId = body.userId;
    const cookie = { cookie: `${body.cookie.name}=${body.cookie.value}` };
    for (const run of ['run-1', 'run-2'])
      await internal('/internal/qa/review-fixtures', { method: 'POST', body: JSON.stringify({ run, media: MEDIA }) });
    expect((await internal('/internal/qa/review-fixtures', { method: 'DELETE' })).status).toBe(200);
    const rounds = (await (
      await app.request(`/api/v1/games/${body.gameId}/review-rounds`, { headers: cookie })
    ).json()) as { rounds: unknown[] };
    const commands = (await (await app.request('/api/v1/me/commands', { headers: cookie })).json()) as {
      commands: unknown[];
    };
    expect([rounds.rounds, commands.commands]).toEqual([[], []]);
  });

  it("keeps the deck's worker and ticket reads empty, not failed, for the repository-less QA game", async () => {
    const { app, deps, internal } = await qaApp();
    const { body } = await session(internal);
    deps.config.instanceOwnerId = body.userId;
    const cookie = { cookie: `${body.cookie.name}=${body.cookie.value}` };
    const workers = await app.request(`/api/v1/games/${body.gameId}/workers`, { headers: cookie });
    expect(workers.status).toBe(200);
    expect(await workers.json()).toMatchObject({ workers: [], daemonUnavailable: false });
    const completed = await app.request(`/api/v1/games/${body.gameId}/tickets/completed`, { headers: cookie });
    expect(await completed.json()).toEqual({ tickets: [], stale: false });
  });

  it('refuses fixtures before the QA account exists', async () => {
    const { internal } = await qaApp();
    const seeded = await internal('/internal/qa/review-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'run-1', media: MEDIA }),
    });
    expect(seeded.status).toBe(409);
  });

  it('leaves every other game on its real aiur instance', async () => {
    const deps = makeDeps();
    const real = { baseUrl: 'real' } as AiurClient;
    const lookup = withQaAiur(
      deps.db,
      createQaAiurClient(deps.db, () => deps.blobStore),
      async () => real,
    );
    expect(await lookup('g_other')).toBe(real);
  });
});

describe('QA Energy budget probe', () => {
  it('exercises real admission routes, fences side effects and restores the QA budget', async () => {
    const { app, deps, internal } = await qaApp();
    const { body: qa } = await session(internal);
    deps.config.instanceOwnerId = qa.userId;
    const assistantCreate = vi.fn().mockResolvedValue({ reply: 'Tell me about the game.' });
    deps.draftConversation = { answer: assistantCreate };
    deps.db.insert(schema.weeklyJobBudgets).values({ email: QA_EMAIL, newGames: 3 }).run();
    expect((await app.request('/internal/qa/energy-budget/begin', { method: 'POST' })).status).toBe(401);
    const begun = await internal('/internal/qa/energy-budget/begin', { method: 'POST' });
    expect(begun.status).toBe(200);
    const { id } = (await begun.json()) as { id: string };
    expect((await internal('/internal/qa/energy-budget/begin', { method: 'POST' })).status).toBe(409);
    const headers = {
      cookie: `${qa.cookie.name}=${qa.cookie.value}`,
      'content-type': 'application/json',
      'x-ogm-internal': INTERNAL_TOKEN,
      'x-ogm-qa-energy-probe': id,
    };
    const choices = {
      genre: 'platformer',
      vibe: 'cozy',
      family: 'chunky-low-poly',
      world: 'floating islands',
      players: 'single',
      pov: 'isometric',
    };
    const draft = () =>
      app.request('/api/v1/game-drafts', { method: 'POST', headers, body: JSON.stringify({ choices }) });
    const result = await draft();
    expect(result.status).toBe(402);
    expect(await result.json()).toMatchObject({ reason: 'weekly_user', window: 'week', resetsAt: expect.any(String) });
    const plan = {
      title: 'Probe',
      summary: 'Probe',
      scope: { included: [], excluded: [] },
      tickets: [{ key: 'qa', skills: [], dependsOn: [], acceptanceCriteria: ['refused'] }],
    };
    const job = (kind: string) =>
      app.request('/api/v1/jobs', {
        method: 'POST',
        headers,
        body: JSON.stringify({ gameId: qa.gameId, branchId: 'main', kind, complexity: 1, start: 'now', plan }),
      });
    const newGame = await job('new_game');
    expect(newGame.status).toBe(402);
    expect(await newGame.json()).toMatchObject({ reason: 'weekly_user', window: 'week' });
    // Edits and fixes have no weekly count (#4034), so only the fence stops the probe from starting them.
    for (const kind of ['feature', 'repair']) expect((await job(kind)).status).toBe(409);
    const report = {
      gameId: qa.gameId,
      buildHash: '0'.repeat(64),
      text: `qa-energy-probe:${id}`,
      error: {
        type: 'QaEnergyProbe',
        message: 'Energy probe',
        frames: [{ file: `/g/${qa.gameId}/qa/probe-${id}.js`, line: 1, fn: id }],
      },
    };
    const reportResponse = await app.request('/api/v1/reports', {
      method: 'POST',
      headers,
      body: JSON.stringify(report),
    });
    expect(reportResponse.status).toBe(502);
    expect(deps.db.select().from(schema.reports).all()).toEqual([]);
    expect(deps.db.select().from(schema.reportSignatures).all()).toEqual([]);
    // Simulate a missing personal guard: the independent fence still prevents dispatch.
    deps.db.update(schema.weeklyJobBudgets).set({ newGames: null }).run();
    expect((await draft()).status).toBe(409);
    expect(assistantCreate).not.toHaveBeenCalled();
    expect(deps.db.select().from(schema.jobs).all()).toEqual([]);
    expect(
      (await internal('/internal/qa/energy-budget/end', { method: 'POST', body: JSON.stringify({ id }) })).status,
    ).toBe(204);
    expect(deps.db.select().from(schema.weeklyJobBudgets).all()).toMatchObject([{ email: QA_EMAIL, newGames: 3 }]);
    // Requests delayed until after restoration still cannot dispatch work or leave a report.
    const staleReport = await app.request('/api/v1/reports', { method: 'POST', headers, body: JSON.stringify(report) });
    expect(staleReport.status).toBe(409);
    expect(deps.db.select().from(schema.reports).all()).toEqual([]);
    expect((await draft()).status).toBe(409);
    const delayedJob = await app.request('/api/v1/jobs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ gameId: qa.gameId, branchId: 'main', kind: 'feature', complexity: 1, start: 'now', plan }),
    });
    expect(delayedJob.status).toBe(409);
    expect(assistantCreate).not.toHaveBeenCalled();
  }, 120_000);
});
