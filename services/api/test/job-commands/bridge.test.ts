import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AiurConfigError, createAiurClient, type AiurClient, type Decision } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER, type AgentOutboxLine } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getChatRuntime } from '../../src/build-chat/routes.js';
import { registerWorkspace } from '../../src/build-chat/outbox-relay.js';
import { insertChatRow, listSince, parseCommand } from '../../src/build-chat/store.js';
import { commandBudget } from '../../src/job-commands/budget.js';
import { statusOf } from '../../src/job-commands/correlate.js';
import { createInboxWriter } from '../../src/job-commands/inbox.js';
import { handle as handleCommand } from '../../src/job-commands/outbox.js';
import { createCommandPoller } from '../../src/job-commands/poller.js';
import { as, chatJob, jobTable, JOB_ID, makeChatApp, makeChatDeps, OTHER_JOB_ID, users } from '../build-chat/setup.js';

const CP_ID = 'cp_01JBX2R1A2B3C4D5E6F7G8H9JK';
const LINE_ID = '01JBX2R1A2B3C4D5E6F7G8H9JK';
const DECISION_ID = 'decision-1';
const DRAFT_ID = 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
const DRAFT_JOB_ID = `draft:${DRAFT_ID}`;
const json = { 'content-type': 'application/json' };

function decision(overrides: Partial<Decision> = {}): Decision {
  return {
    decision_id: DECISION_ID,
    version: 2,
    ticket: { identifier: '142' },
    kind: 'direction_checkpoint',
    authority: 'supervisor_allowed',
    blocking: true,
    reversibility: 'reversible',
    question: 'Which door?',
    options: [
      { id: 'wood', label: 'Wooden' },
      { id: 'iron', label: 'Iron' },
    ],
    recommendation: { option_id: 'iron', reason: 'Fits the castle' },
    context: { long_context_markdown: `<!-- gm-command:${CP_ID} -->` },
    created_at: '2026-11-01T09:15:00Z',
    decision_status: 'open',
    ...overrides,
  } as Decision;
}

function commandLine(overrides: Record<string, unknown> = {}): AgentOutboxLine {
  return {
    v: 1,
    id: LINE_ID,
    job_id: JOB_ID,
    at: '2026-11-01T09:15:00Z',
    type: 'command.request',
    payload: {
      command_id: CP_ID,
      question: 'Which door?',
      options: [
        { id: 'wood', label: 'Wooden' },
        { id: 'iron', label: 'Iron' },
      ],
      recommend: 'iron',
      blocking: true,
      ...overrides,
    },
  };
}

function insertOpenCommand(deps: ReturnType<typeof makeChatDeps>, linked = true): void {
  insertChatRow(deps.sqlite, {
    id: LINE_ID,
    jobId: JOB_ID,
    actor: 'agent',
    kind: 'command',
    text: 'Which door?',
    command: {
      command_id: CP_ID,
      decision_id: linked ? DECISION_ID : '',
      version: linked ? 2 : undefined,
      question: 'Which door?',
      options: [
        { id: 'wood', label: 'Wooden' },
        { id: 'iron', label: 'Iron' },
      ],
      recommend: 'iron',
      blocking: true,
      status: 'open',
    },
  });
}

afterEach(() => vi.restoreAllMocks());

describe('command outbox and budget', () => {
  it('stores an open command, retaining only media rows from the same job', async () => {
    const deps = makeChatDeps();
    const validMedia = insertChatRow(deps.sqlite, {
      jobId: JOB_ID,
      actor: 'agent',
      kind: 'image',
      text: 'wood preview',
    }).row!;
    const otherMedia = insertChatRow(deps.sqlite, {
      jobId: OTHER_JOB_ID,
      actor: 'agent',
      kind: 'image',
      text: 'other job preview',
    }).row!;
    const publish = vi.fn();

    await handleCommand(
      commandLine({
        options: [
          { id: 'wood', label: 'Wooden', media_id: validMedia.id },
          { id: 'iron', label: 'Iron', media_id: otherMedia.id },
        ],
        topic: 'Door material',
        play_url: 'https://example.test/play/demo',
      }),
      {
        jobId: JOB_ID,
        workspaceRoot: mkdtempSync(join(tmpdir(), 'ogm-command-outbox-')),
        sqlite: deps.sqlite,
        blobStore: deps.blobStore,
        publish,
        log: deps.log,
      },
    );

    const row = listSince(deps.sqlite, JOB_ID, 0).find(({ kind }) => kind === 'command')!;
    expect(parseCommand(row)).toMatchObject({
      command_id: CP_ID,
      decision_id: '',
      status: 'open',
      topic: 'Door material',
      play_url: 'https://example.test/play/demo',
      options: [{ id: 'wood', media_id: validMedia.id }, { id: 'iron' }],
    });
    expect(publish).toHaveBeenCalledWith(JOB_ID);
    expect(commandBudget(deps.sqlite, JOB_ID, 'new_game')).toEqual({ used: 1, max: 3 });
    expect(commandBudget(deps.sqlite, JOB_ID, 'scope')).toEqual({ used: 1, max: 8 });
  });

  // A playable option (#608) is played in the card, so its slice and provenance survive when stray media is dropped.
  it('keeps option provenance and playable slices when media is rejected', async () => {
    const deps = makeChatDeps();
    const otherMedia = insertChatRow(deps.sqlite, { jobId: OTHER_JOB_ID, actor: 'agent', kind: 'image' }).row!;
    const slow = { scenario: 'scenario=sandbox&speed=slow', seconds: 8, lead_in: 'one-chain' };
    const fast = { scenario: 'scenario=sandbox&speed=fast', seconds: 5 };

    await handleCommand(
      commandLine({
        options: [
          { id: 'wood', label: 'Slow', playable: slow },
          {
            id: 'iron',
            label: 'Fast',
            media_id: otherMedia.id,
            playable: fast,
            provenance: {
              packs: ['generated-pack'],
              assets: [],
              generator: 'gm shot',
              built_at: '2026-11-09T00:00:00.000Z',
            },
            aiGenerated: true,
          },
        ],
      }),
      {
        jobId: JOB_ID,
        workspaceRoot: mkdtempSync(join(tmpdir(), 'ogm-command-outbox-')),
        sqlite: deps.sqlite,
        blobStore: deps.blobStore,
        publish: vi.fn(),
        log: deps.log,
      },
    );

    const row = listSince(deps.sqlite, JOB_ID, 0).find(({ kind }) => kind === 'command')!;
    expect(parseCommand(row)?.options).toEqual([
      { id: 'wood', label: 'Slow', playable: slow },
      {
        id: 'iron',
        label: 'Fast',
        playable: fast,
        provenance: {
          packs: ['generated-pack'],
          assets: [],
          generator: 'gm shot',
          built_at: '2026-11-09T00:00:00.000Z',
        },
        aiGenerated: true,
      },
    ]);
  });
});

describe('command poller', () => {
  it('keeps unknown future decision statuses open', () => {
    expect(statusOf(decision({ decision_status: 'waiting_for_future_route' }))).toBe('open');
  });

  it('links marker Commands, mirrors creator-facing native questions, and marks missing open Commands moot', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'ogm-command-poller-'));
    const deps = makeChatDeps();
    registerWorkspace(deps.sqlite, JOB_ID, workspace);
    insertOpenCommand(deps, false);
    const native = decision({
      decision_id: 'native-1',
      kind: 'native_question',
      question: 'Which path?',
      questions: [{ question: 'Which path?', multi_select: false }],
      context: { short_summary: 'Forest path choice', long_context_markdown: CREATOR_AUDIENCE_MARKER },
      blocking: false,
    });
    // An engineering question an agent raised with plain `aiur command request`: the Executor's, never the creator's.
    const engineering = decision({
      decision_id: 'engineering-1',
      kind: 'native_question',
      question: 'Retry the vision broker after HTTP 402?',
      questions: [{ question: 'Retry the vision broker after HTTP 402?', multi_select: false }],
      context: { short_summary: 'Vision broker 402' },
      blocking: false,
    });
    // A creator question whose summary is a sentence, not a topic: the inbox keeps the job's title.
    const longSummary = decision({
      decision_id: 'long-summary-1',
      kind: 'native_question',
      question: 'Which door?',
      questions: [{ question: 'Which door?', multi_select: false }],
      context: { short_summary: 'Door '.repeat(30).trim(), long_context_markdown: CREATOR_AUDIENCE_MARKER },
      blocking: false,
    });
    const unrelated = decision({
      decision_id: 'unrelated-1',
      kind: null,
      question: 'Free-form observation?',
      options: [],
      context: {},
    });
    const multiSelect = decision({
      decision_id: 'multi-select-1',
      kind: 'native_question',
      question: 'Which paths?',
      questions: [{ multi_select: true }],
      context: {},
    });
    const decisions = vi
      .fn()
      .mockResolvedValueOnce([decision(), native, unrelated, multiSelect, engineering, longSummary])
      .mockResolvedValueOnce([]);
    const client = { decisions } as unknown as AiurClient;
    deps.registry.aiurClientFor = () => client;
    const publish = vi.fn();
    const poller = createCommandPoller({
      db: deps.db,
      sqlite: deps.sqlite,
      jobs: () => deps.registry.chatJobs,
      clientFor: () => deps.registry.aiurClientFor,
      inbox: createInboxWriter({ sqlite: deps.sqlite, log: deps.log }),
      publish,
      log: deps.log,
    });

    await poller.tick();
    let commands = listSince(deps.sqlite, JOB_ID, 0).filter(({ kind }) => kind === 'command');
    expect(commands.map(parseCommand)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ command_id: CP_ID, decision_id: DECISION_ID, version: 2 }),
        expect.objectContaining({
          decision_id: 'native-1',
          question: 'Which path?',
          topic: 'Forest path choice',
          status: 'open',
        }),
      ]),
    );
    expect(decisions).toHaveBeenCalledWith({ ticket: '142', limit: 50 });
    expect(commands.map(parseCommand)).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ decision_id: 'unrelated-1' }),
        expect.objectContaining({ decision_id: 'multi-select-1' }),
      ]),
    );
    expect(commands.map(parseCommand)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ decision_id: 'engineering-1' })]),
    );
    const door = commands.map(parseCommand).find(({ decision_id }) => decision_id === 'long-summary-1');
    expect(door).toMatchObject({ question: 'Which door?' });
    expect(door).not.toHaveProperty('topic');

    await poller.tick();
    commands = listSince(deps.sqlite, JOB_ID, 0).filter(({ kind }) => kind === 'command');
    expect(commands.map(parseCommand)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ decision_id: DECISION_ID, status: 'moot' }),
        expect.objectContaining({ decision_id: 'native-1', status: 'moot' }),
      ]),
    );
    expect(JSON.parse(readFileSync(join(workspace, '.gm/inbox/commands', `${CP_ID}.json`), 'utf8'))).toMatchObject({
      command_id: CP_ID,
      decision_id: DECISION_ID,
      status: 'moot',
    });
    expect(publish).toHaveBeenCalled();
  });

  it('logs one outage per failure streak, reports a missing supervisor token, and changes no cards', async () => {
    const deps = makeChatDeps();
    insertOpenCommand(deps, false);
    deps.registry.aiurClientFor = () =>
      ({
        decisions: vi.fn().mockRejectedValue(new AiurConfigError('missing supervisor token')),
      }) as unknown as AiurClient;
    const supervisorTokenStatus = vi.fn();
    const poller = createCommandPoller({
      db: deps.db,
      sqlite: deps.sqlite,
      jobs: () => deps.registry.chatJobs,
      clientFor: () => deps.registry.aiurClientFor,
      inbox: createInboxWriter({ sqlite: deps.sqlite, log: deps.log }),
      publish: vi.fn(),
      log: deps.log,
      supervisorTokenStatus,
    });

    await poller.tick();
    await poller.tick();

    expect(deps.lines.filter(({ event }) => event === 'command-poll-error')).toHaveLength(1);
    expect(supervisorTokenStatus).toHaveBeenCalledWith('game-1', true);
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0)[0]!)).toMatchObject({ decision_id: '', status: 'open' });
  });

  it('retries a terminal inbox write before changing the card state', async () => {
    const deps = makeChatDeps();
    insertOpenCommand(deps);
    const terminal = decision({ decision_status: 'decided', answer: { selected_option_id: 'wood' } });
    deps.registry.aiurClientFor = () => ({ decisions: vi.fn().mockResolvedValue([terminal]) }) as unknown as AiurClient;
    const write = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce(true);
    const poller = createCommandPoller({
      db: deps.db,
      sqlite: deps.sqlite,
      jobs: () => deps.registry.chatJobs,
      clientFor: () => deps.registry.aiurClientFor,
      inbox: { write },
      publish: vi.fn(),
      log: deps.log,
    });

    await poller.tick();
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0)[0]!)).toMatchObject({ status: 'open' });

    await poller.tick();
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0).at(-1)!)).toMatchObject({
      status: 'answered',
      option_id: 'wood',
    });
    expect(write).toHaveBeenCalledTimes(2);
  });
});

describe('command routes and inbox', () => {
  it('answers once with the listed version, updates the card, and writes both inbox names', async () => {
    const requests: { url: string; headers: Headers; body: unknown }[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      return new Response(
        JSON.stringify({ status: 'accepted', decision: decision({ answer: { selected_option_id: 'iron' } }) }),
        {
          status: 202,
          headers: json,
        },
      );
    });
    const client = createAiurClient(
      { baseUrl: 'http://127.0.0.1:4101', token: 'client-token', supervisorToken: 'supervisor-token' },
      fetchImpl,
    );
    const jobs = jobTable(chatJob({ kind: 'new_game' }));
    const { app, deps } = await makeChatApp(jobs, client);
    const workspace = mkdtempSync(join(tmpdir(), 'ogm-command-answer-'));
    registerWorkspace(deps.sqlite, JOB_ID, workspace);
    insertOpenCommand(deps);

    const response = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({ option_id: 'iron' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'answered', decision_id: DECISION_ID, option_id: 'iron' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: `http://127.0.0.1:4101/api/v1/decisions/${DECISION_ID}/decide`,
      body: {
        option_id: 'iron',
        expected_version: 2,
        idempotency_key: `ogm:player:${CP_ID}:2`,
        rationale: "Creator chose 'Iron' in the build chat",
      },
    });
    expect(requests[0]!.headers.get('authorization')).toBe('Bearer supervisor-token');
    expect(requests[0]!.headers.get('x-aiur-request')).toBe('1');
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0).at(-1)!)).toMatchObject({
      status: 'answered',
      option_id: 'iron',
    });
    // `.gm/inbox/checkpoints` is where a waiter started before #571 looks; it is written for one release.
    for (const name of [CP_ID, DECISION_ID].flatMap((id) => [`commands/${id}`, `checkpoints/${id}`])) {
      expect(JSON.parse(readFileSync(join(workspace, '.gm/inbox', `${name}.json`), 'utf8'))).toMatchObject({
        command_id: CP_ID,
        decision_id: DECISION_ID,
        option_id: 'iron',
        status: 'answered',
      });
    }
    expect(getChatRuntime(deps)).toBeDefined();
  });

  it('answers a job-owned review under the creator identity', async () => {
    const requests: { url: string; body: unknown }[] = [];
    const terminal = decision({
      decision_status: 'decided',
      answer: { selected_option_id: 'iron', actor: { kind: 'operator', id: 'owner' } },
    } as never);
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/commands/scope'))
        return new Response(JSON.stringify({ token: 'scoped' }), { status: 200, headers: json });
      if (url.endsWith('/answer')) return new Response('{}', { status: 200, headers: json });
      return new Response(JSON.stringify(terminal), { status: 200, headers: json });
    });
    const client = createAiurClient(
      { baseUrl: 'http://127.0.0.1:4101', token: 'client-token', supervisorToken: 'supervisor-token' },
      fetchImpl,
    );
    const { app, deps } = await makeChatApp(jobTable(chatJob({ kind: 'new_game' })), client);
    const workspace = mkdtempSync(join(tmpdir(), 'ogm-command-review-'));
    registerWorkspace(deps.sqlite, JOB_ID, workspace);
    insertOpenCommand(deps);
    const response = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({
        option_id: 'iron',
        review: { likes: [], dislikes: [{ option_id: 'iron' }], notes: 'Change it', reReview: true },
      }),
    });
    expect(response.status).toBe(200);
    const grant = requests.find((request) => request.url.endsWith('/commands/scope'));
    expect(grant?.body).toMatchObject({ tickets: ['142'], principal: expect.any(String) });
    const answer = requests.find((request) => request.url.endsWith('/answer'));
    expect(JSON.parse((answer?.body as { custom_response: string }).custom_response)).toMatchObject({
      reReview: true,
      notes: 'Change it',
    });
  });

  it.each([
    { result: 'accepted', state: 'answered', decisionStatus: 'decided', selected: 'iron', status: 'answered' },
    {
      result: 'accepted before enrichment',
      state: 'answered',
      decisionStatus: 'decided',
      selected: 'iron',
      status: 'answered',
    },
    {
      result: 'answered elsewhere',
      state: 'conflict',
      decisionStatus: 'decided',
      selected: 'wood',
      status: 'answered',
    },
    {
      result: 'answered elsewhere after relabeling',
      state: 'conflict',
      decisionStatus: 'decided',
      selected: 'iron',
      status: 'answered',
    },
    {
      result: 'answered elsewhere at a newer revision',
      state: 'conflict',
      decisionStatus: 'decided',
      selected: 'iron',
      status: 'answered',
    },
    { result: 'stale', state: 'conflict', decisionStatus: 'open', selected: undefined, status: 'open' },
    { result: 'withdrawn', state: 'expired', decisionStatus: 'dismissed', selected: undefined, status: 'moot' },
  ] as const)('reconciles a scoped draft answer when Aiur reports $result', async (example) => {
    const open = decision({
      kind: 'native_question',
      authority: 'human_required',
      context: { long_context_markdown: CREATOR_AUDIENCE_MARKER },
      questions: [],
    });
    const revisedOptions = [
      { id: 'wood', label: 'Oak' },
      { id: 'glass', label: 'Glass' },
    ];
    const relabeled = example.result === 'answered elsewhere after relabeling';
    const enriched = example.result === 'accepted before enrichment';
    const acceptedAtNewRevision = example.result === 'answered elsewhere at a newer revision';
    const acceptsAnswer = example.state === 'answered';
    const updated = {
      ...open,
      version: example.result === 'accepted' ? open.version : 3,
      decision_status: example.decisionStatus,
      ...(example.result === 'stale' || enriched ? { options: revisedOptions, recommendation: null } : {}),
      ...(relabeled
        ? {
            options: [
              { id: 'wood', label: 'Wooden' },
              { id: 'iron', label: 'Cast iron' },
            ],
          }
        : {}),
      ...(example.selected === undefined
        ? {}
        : {
            answer: {
              selected_option_id: example.selected,
              ...(enriched ? { decision_version: open.version } : {}),
              ...(acceptedAtNewRevision ? { decision_version: 3 } : {}),
            },
          }),
    };
    let listed = open;
    let polledCommand: ReturnType<typeof parseCommand> = null;
    const requests: { path: string; token: string | null; body: unknown }[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const token = new Headers(init?.headers).get('authorization');
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ path, token, body });
      if (path === '/api/v1/decisions') return Response.json({ decisions: [listed] });
      if (path === '/api/v1/commands/scope') return Response.json({ token: 'scoped' });
      if (path === `/api/v1/commands/${DECISION_ID}/answer`) {
        if (enriched) {
          listed = updated;
          await poller.tick();
          polledCommand = parseCommand(listSince(deps.sqlite, DRAFT_JOB_ID, 0)[0]!);
        }
        return Response.json({ command: { state: example.state } });
      }
      if (path === `/api/v1/decisions/${DECISION_ID}`) return Response.json(updated);
      return Response.json({ error: 'human_required' }, { status: 403 });
    });
    const client = createAiurClient(
      { baseUrl: 'http://127.0.0.1:4101', token: 'client-token', supervisorToken: 'supervisor-token' },
      fetchImpl,
    );
    const jobs = jobTable(chatJob({ jobId: DRAFT_JOB_ID, gameId: DRAFT_ID, kind: 'scope' }));
    const { app, deps } = await makeChatApp(jobs, client, false);
    const workspace = mkdtempSync(join(tmpdir(), 'ogm-draft-answer-'));
    registerWorkspace(deps.sqlite, DRAFT_JOB_ID, workspace);
    const poller = createCommandPoller({
      db: deps.db,
      sqlite: deps.sqlite,
      jobs: () => jobs.directory,
      clientFor: () => deps.registry.aiurClientFor,
      inbox: createInboxWriter({ sqlite: deps.sqlite, log: deps.log }),
      publish: vi.fn(),
      log: deps.log,
    });
    await poller.tick();
    const rows = listSince(deps.sqlite, DRAFT_JOB_ID, 0);
    expect(rows).toHaveLength(1);
    const [row] = rows;

    const answer = (optionId: string, expectedVersion?: number) =>
      app.request(`/api/v1/jobs/${encodeURIComponent(DRAFT_JOB_ID)}/commands/${row!.id}/answer`, {
        method: 'POST',
        headers: { ...json, ...as('owner') },
        body: JSON.stringify({ option_id: optionId, expected_version: expectedVersion }),
      });
    const response = await answer('iron', open.version);

    if (acceptsAnswer) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'answered', option_id: 'iron' });
    } else {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ status: example.status === 'open' ? 'open' : 'answered' });
    }
    expect(requests.find(({ path }) => path === '/api/v1/commands/scope')?.body).toMatchObject({
      tickets: ['142'],
      principal: users.owner.userId,
    });
    expect(requests.find(({ path }) => path === `/api/v1/commands/${DECISION_ID}/answer`)).toMatchObject({
      token: 'Bearer scoped',
      body: { option_id: 'iron', expected_version: 2 },
    });
    expect(requests.some(({ path }) => path.endsWith('/decide'))).toBe(false);
    const command = parseCommand(listSince(deps.sqlite, DRAFT_JOB_ID, 0)[0]!);
    expect(command).toMatchObject({ status: example.status, version: updated.version });
    expect(command?.option_id).toBe(example.selected);
    if (example.result === 'stale') {
      expect(command?.options).toEqual(revisedOptions);
      expect(command?.recommend).toBeUndefined();
    }
    if (relabeled) expect(command?.options).toEqual(updated.options);
    if (enriched) {
      const acceptedChoice = { options: open.options, answer_version: open.version, option_id: 'iron' };
      expect(polledCommand).toMatchObject(acceptedChoice);
      expect(command).toMatchObject(acceptedChoice);
    }
    if (example.result === 'accepted') {
      const callsAfterAnswer = requests.length;
      expect((await answer('iron', open.version)).status).toBe(200);
      const competing = await answer('wood', open.version);
      expect(competing.status).toBe(409);
      expect(await competing.json()).toEqual({ status: 'answered', by: 'other', option_id: 'iron' });
      expect(requests).toHaveLength(callsAfterAnswer);
      listed = {
        ...updated,
        version: open.version + 1,
        question: 'Which doorway?',
        options: revisedOptions,
        recommendation: { option_id: 'glass' },
        context: { long_context_markdown: `${CREATOR_AUDIENCE_MARKER}\n<!-- gm-choice-kind:media -->` },
      };
      await poller.tick();
      const afterEnrichment = parseCommand(listSince(deps.sqlite, DRAFT_JOB_ID, 0)[0]!);
      expect(afterEnrichment).toMatchObject({
        status: 'answered',
        option_id: 'iron',
        version: listed.version,
        question: open.question,
        options: open.options,
        recommend: 'iron',
      });
      expect(afterEnrichment?.choice_kind).toBeUndefined();
      expect(afterEnrichment?.corrected_option_id).toBeUndefined();
      const callsAfterEnrichment = requests.length;
      expect((await answer('iron', open.version)).status).toBe(200);
      expect((await answer('iron', open.version - 1)).status).toBe(409);
      expect((await answer('wood', open.version)).status).toBe(409);
      expect(requests).toHaveLength(callsAfterEnrichment);
    }
    const inbox = join(workspace, '.gm/inbox/commands', `${DECISION_ID}.json`);
    if (example.status === 'open') {
      expect(() => readFileSync(inbox, 'utf8')).toThrow(/ENOENT/);
    } else {
      const record = JSON.parse(readFileSync(inbox, 'utf8'));
      expect(record.status).toBe(example.status);
      expect(record.option_id).toBe(example.selected);
    }
  });

  it('publishes revised native draft options and rejects an answer from the old card', async () => {
    const open = decision({
      version: 1,
      kind: 'native_question',
      authority: 'human_required',
      context: { long_context_markdown: CREATOR_AUDIENCE_MARKER },
      questions: [],
    });
    const revised = {
      ...open,
      version: 2,
      question: 'Which door material?',
      options: [
        { id: 'wood', label: 'Oak' },
        { id: 'iron', label: 'Cast iron' },
      ],
      recommendation: { option_id: 'wood' },
    };
    const decisions = vi.fn().mockResolvedValueOnce([open]).mockResolvedValue([revised]);
    const answerAsCreator = vi.fn();
    const client = { decisions, answerAsCreator } as unknown as AiurClient;
    const jobs = jobTable(chatJob({ jobId: DRAFT_JOB_ID, gameId: DRAFT_ID, kind: 'scope' }));
    const { app, deps } = await makeChatApp(jobs, client, false);
    const publish = vi.fn();
    const poller = createCommandPoller({
      db: deps.db,
      sqlite: deps.sqlite,
      jobs: () => jobs.directory,
      clientFor: () => deps.registry.aiurClientFor,
      inbox: createInboxWriter({ sqlite: deps.sqlite, log: deps.log }),
      publish,
      log: deps.log,
    });
    const jobPath = `/api/v1/jobs/${encodeURIComponent(DRAFT_JOB_ID)}`;
    await poller.tick();
    const [first] = listSince(deps.sqlite, DRAFT_JOB_ID, 0);
    await poller.tick();
    const history = await app.request(`${jobPath}/chat/messages`, { headers: as('owner') });
    expect(await history.json()).toMatchObject({
      messages: [
        {
          id: first!.id,
          command: { version: 2, question: revised.question, options: revised.options, recommend: 'wood' },
        },
      ],
    });
    await poller.tick();
    expect(publish).toHaveBeenCalledTimes(2);

    const answer = await app.request(`${jobPath}/commands/${first!.id}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({ option_id: 'iron', expected_version: 1 }),
    });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ status: 'open', by: 'other' });
    expect(answerAsCreator).not.toHaveBeenCalled();
  });

  it('refreshes a 409 winner without making a second decide request', async () => {
    const methods: string[] = [];
    const winner = decision({ decision_status: 'decided', answer: { selected_option_id: 'wood' } });
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      if (init?.method === 'POST') return new Response(JSON.stringify({ error: 'decision_conflict' }), { status: 409 });
      return new Response(JSON.stringify(winner), { status: 200, headers: json });
    });
    const client = createAiurClient(
      { baseUrl: 'http://127.0.0.1:4101', token: 'client-token', supervisorToken: 'supervisor-token' },
      fetchImpl,
    );
    const { app, deps } = await makeChatApp(jobTable(chatJob()), client);
    insertOpenCommand(deps);

    const response = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({ option_id: 'iron' }),
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ status: 'answered', by: 'other', option_id: 'wood' });
    expect(methods).toEqual(['POST', 'GET']);
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0).at(-1)!)).toMatchObject({
      status: 'answered',
      option_id: 'wood',
    });
  });

  it('keeps a command request when a stale-version conflict refreshes to a newer open version', async () => {
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ error: 'decision_conflict' }), { status: 409 });
      return new Response(JSON.stringify(decision({ version: 3 })), { status: 200, headers: json });
    });
    const client = createAiurClient(
      { baseUrl: 'http://127.0.0.1:4101', token: 'client-token', supervisorToken: 'supervisor-token' },
      fetchImpl,
    );
    const { app, deps } = await makeChatApp(jobTable(chatJob()), client);
    insertOpenCommand(deps);

    const response = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({ option_id: 'iron' }),
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ status: 'open', by: 'other' });
    expect(parseCommand(listSince(deps.sqlite, JOB_ID, 0).at(-1)!)).toMatchObject({ status: 'open', version: 3 });
    expect(deps.lines).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 'command-inbox-workspace-missing' })]),
    );
  });

  it('returns not_linked, enforces creator ownership, and reports the job budget', async () => {
    const { app, deps } = await makeChatApp(jobTable(chatJob({ kind: 'new_game' })));
    insertOpenCommand(deps, false);
    insertChatRow(deps.sqlite, {
      jobId: JOB_ID,
      actor: 'agent',
      kind: 'command',
      command: {
        command_id: 'native-2',
        decision_id: 'native-2',
        version: 1,
        question: 'Another?',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' },
        ],
        status: 'answered',
        option_id: 'yes',
      },
    });

    const unlinked = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('owner') },
      body: JSON.stringify({ option_id: 'iron' }),
    });
    expect(unlinked.status).toBe(425);
    expect(await unlinked.json()).toEqual({ status: 'not_linked' });
    expect(
      (
        await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
          method: 'POST',
          headers: { ...json, ...as('player') },
          body: JSON.stringify({ option_id: 'iron' }),
        })
      ).status,
    ).toBe(403);

    const budget = await app.request(`/api/v1/jobs/${JOB_ID}/commands/budget`, { headers: as('owner') });
    expect(await budget.json()).toEqual({ used: 2, max: 3 });
  });
});
