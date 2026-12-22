import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EXIT, type GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/chat-e2e.js';
import { tempDir } from './helpers.js';

const { qaChatGameOwner, chatWorkSnapshot, chatE2e, withWebkit } = vi.hoisted(() => ({
  qaChatGameOwner: vi.fn(),
  chatWorkSnapshot: vi.fn(),
  chatE2e: vi.fn(),
  withWebkit: vi.fn(),
}));
vi.mock('../src/qa-chat-audit.js', () => ({
  qaChatGameOwner,
  chatWorkSnapshot,
  withChatAuditLocks: (_dir: string, _wait: number, run: () => unknown) => run(),
}));
vi.mock('../src/qa-chat-e2e.js', () => ({ chatE2e }));
vi.mock('../src/qa.js', () => ({ withWebkit }));
vi.mock('@ogm/gm-verify', () => ({ hasFfmpeg: () => true, encodeMp4: vi.fn() }));

const origin = 'https://preview.example.test';
const sha = 'a'.repeat(40);
const email = 'qa-health-maker@app.example.test';
const session = `OGM_QA_EMAIL=${email}\nOGM_QA_GAME_ID=g_qa\nOGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=qa-secret\nOGM_QA_SESSION_EXPIRES=2099-01-01T00:00:00Z\n`;

function setup(chatSession = session) {
  const cwd = tempDir();
  writeFileSync(join(cwd, 'qa.env'), session);
  writeFileSync(
    join(cwd, 'qa-chat.env'),
    `OGM_QA_CHAT_ORIGIN=${origin}\nOGM_QA_CHAT_DB=${join(cwd, 'qa.sqlite')}\nOGM_QA_CHAT_REPOS=example/games\n${chatSession}`,
  );
  const ctx: GmContext = {
    cwd,
    env: { OGM_ENV_DIR: cwd },
    assetsRoot: null,
    skillsDir: null,
    config: { verifySoftwareGl: false, verifyQueue: false },
    json: false,
    limit: 10,
    fields: null,
    out: vi.fn(),
    err: vi.fn(),
    emit: vi.fn(),
    blobRoot: null,
    blocklistFile: null,
  };
  return {
    ctx,
    run: (game = 'g_qa') => command.run(ctx, ['editor'], { sha, game }),
    runTerminal: () => command.run(ctx, ['ticket'], { sha, game: 'g_qa', 'terminal-job': 'j_failed' }),
  };
}

function serveChat(history: Response, job?: unknown) {
  const request = vi.fn(async (url: string) => {
    if (url === `${origin}/ogm-build.json`) return Response.json({ sha });
    if (url === `${origin}/api/v1/me`) return Response.json({ user: { id: 'qa-owner', email }, capability: 'creator' });
    if (url === `${origin}/api/v1/games/g_qa/conversation/messages?branch=main`) return history;
    if (url === `${origin}/api/v1/jobs/j_failed`) return Response.json(job);
    if (url === `${origin}/api/v1/games/g_qa/conversation/messages?branch=branch-old&job=j_failed`) return history;
    throw new Error('unexpected URL');
  });
  vi.stubGlobal('fetch', request);
  return request;
}

beforeEach(() => {
  qaChatGameOwner.mockReturnValue('qa-owner');
  withWebkit.mockImplementation((_ctx, run) => run({}));
  chatE2e.mockImplementation(async (_browser, config) => {
    await config.snapshot();
    return { ok: true, failures: [], replyMs: 10 };
  });
});

const job = {
  id: 'j_failed',
  gameId: 'g_qa',
  creatorId: 'qa-owner',
  state: 'failed',
  branchId: 'branch-old',
  plan: { title: 'Restyle the QA title' },
};

it('resolves the real terminal Activity job before opening its scoped conversation', async () => {
  const request = serveChat(Response.json({ messages: [] }), job);
  const { runTerminal, ctx } = setup();
  expect(await runTerminal()).toBe(EXIT.ok);
  expect(request).toHaveBeenCalledWith(
    `${origin}/api/v1/jobs/j_failed`,
    expect.objectContaining({ redirect: 'error' }),
  );
  expect(request).toHaveBeenCalledWith(
    `${origin}/api/v1/games/g_qa/conversation/messages?branch=branch-old&job=j_failed`,
    expect.objectContaining({ redirect: 'error' }),
  );
  expect(chatE2e).toHaveBeenCalledWith(
    {},
    expect.objectContaining({
      target: {
        surface: 'ticket',
        gameId: 'g_qa',
        terminalJob: { id: job.id, branchId: job.branchId, title: job.plan.title },
      },
    }),
  );
  expect(chatWorkSnapshot).toHaveBeenCalledWith(join(ctx.cwd, 'qa.sqlite'), ['example/games'], 'g_qa');
});

it.each([{ creatorId: 'another-owner' }, { gameId: 'another-game' }, { id: 'j_another' }, { state: 'running' }])(
  'refuses the terminal check when the returned task differs by %o',
  async (mismatch) => {
    serveChat(Response.json({ messages: [] }), { ...job, ...mismatch });
    expect(await setup().runTerminal()).toBe(EXIT.failed);
    expect(withWebkit).not.toHaveBeenCalled();
  },
);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('uses the current QA owner and scopes the audit to the QA game', async () => {
  const request = serveChat(Response.json({ messages: [] }));
  const { ctx, run } = setup();
  expect(await run()).toBe(EXIT.ok);
  expect(qaChatGameOwner).toHaveBeenCalledWith(join(ctx.cwd, 'qa.sqlite'), 'g_qa');
  expect(request).toHaveBeenCalledWith(
    `${origin}/api/v1/me`,
    expect.objectContaining({ redirect: 'error', headers: { cookie: 'session=qa-secret' } }),
  );
  expect(chatWorkSnapshot).toHaveBeenCalledWith(join(ctx.cwd, 'qa.sqlite'), ['example/games'], 'g_qa');
});

it.each([
  ['editor', {}, { surface: 'editor', gameId: 'g_qa' }],
  ['game', {}, { surface: 'game', gameId: 'g_qa' }],
  [
    'ticket',
    { 'terminal-job': 'j_failed' },
    {
      surface: 'ticket',
      gameId: 'g_qa',
      terminalJob: { id: job.id, branchId: job.branchId, title: job.plan.title },
    },
  ],
])('checks live voice in the private %s chat', async (surface, flags, target) => {
  serveChat(Response.json({ messages: [] }), job);
  const { ctx } = setup();
  expect(await command.run(ctx, [surface], { sha, game: 'g_qa', voice: true, ...flags })).toBe(EXIT.ok);
  expect(chatE2e).toHaveBeenCalledWith({}, expect.objectContaining({ voice: true, target }));
});

it.each([
  ['executor', {}],
  ['ticket', { ticket: '12' }],
])('refuses the voice flag on the %s chat, which voice-e2e checks', async (surface, flags) => {
  const { ctx } = setup();
  await expect(command.run(ctx, [surface], { sha, game: 'g_qa', voice: true, ...flags })).rejects.toThrow(
    '--voice requires the editor, the game or --terminal-job',
  );
});

it.each([
  [503, 'conversation_unavailable', EXIT.timeout],
  [503, 'other_error', EXIT.failed],
  [401, 'unauthorized', EXIT.failed],
])('reports HTTP %s %s as exit %s without opening a browser', async (status, error, code) => {
  serveChat(Response.json({ error }, { status }));
  const { run, ctx } = setup();
  expect(await run()).toBe(code);
  expect(ctx.out).toHaveBeenCalledWith(`exit=${code} qa-chat-e2e-editor`);
  expect(withWebkit).not.toHaveBeenCalled();
});

it('rejects unrelated games and stale chat credentials before any network request', async () => {
  const request = serveChat(Response.json({ messages: [] }));
  expect(await setup().run('g_other')).toBe(EXIT.failed);
  expect(await setup(session.replace('qa-secret', 'stale-secret')).run()).toBe(EXIT.failed);
  expect(request).not.toHaveBeenCalled();
  expect(withWebkit).not.toHaveBeenCalled();
});
