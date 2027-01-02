import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentOutboxLine } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { registerWorkspace } from '../../src/build-chat/outbox-relay.js';
import { insertChatRow, listSince, parseCommand } from '../../src/build-chat/store.js';
import { handle as handleCommand } from '../../src/job-commands/outbox.js';
import { decidedPictures } from '../../src/tasks/task-picture.js';
import { insertJob } from '../budget/fixture.js';
import { as, chatJob, jobTable, JOB_ID, makeChatApp, makeChatDeps, users } from '../build-chat/setup.js';
import { makeApp } from '../helpers.js';

// Where no Aiur link answers a job (#4919), the app keeps the agent's question: listed, answered once, delivered.
const CP_ID = 'cp_01JBX2R1A2B3C4D5E6F7G8H9JK';
const APP_ID = `app_${CP_ID}`;
const GAME_ID = chatJob().gameId;
const json = { 'content-type': 'application/json' };

const line: AgentOutboxLine = {
  v: 1,
  id: '01JBX2R1A2B3C4D5E6F7G8H9JK',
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
    text_only: true,
  },
};

async function asked(appOwns: boolean | undefined, payload: Record<string, unknown> = {}) {
  const { app, deps } = await makeChatApp(jobTable(chatJob({ kind: 'new_game', aiur: null })));
  deps.config.aiurEnabled = false;
  /* The game's list reads its jobs from the jobs table. */
  insertJob(deps, { id: JOB_ID, gameId: GAME_ID, creatorId: users.owner.userId, aiurIssueNumber: 12 });
  const workspace = mkdtempSync(join(tmpdir(), 'ogm-app-question-'));
  registerWorkspace(deps.sqlite, JOB_ID, workspace);
  const refused = await handleCommand({ ...line, payload: { ...line.payload, ...payload } } as AgentOutboxLine, {
    ...{ jobId: JOB_ID, workspaceRoot: workspace, db: deps.db, sqlite: deps.sqlite, blobStore: deps.blobStore },
    ...{ publish: vi.fn(), notify: vi.fn(), log: deps.log },
    ...(appOwns === undefined ? {} : { appOwnsQuestions: async () => appOwns }),
  }).then(
    () => false,
    () => true,
  );
  const stored = () => parseCommand(listSince(deps.sqlite, JOB_ID, 0).find(({ kind }) => kind === 'command')!)!;
  const inbox = () => JSON.parse(readFileSync(join(workspace, '.gm/inbox/commands', `${CP_ID}.json`), 'utf8'));
  const answer = (path: string, body: object) =>
    app.request(`/api/v1${path}`, { method: 'POST', headers: { ...json, ...as('owner') }, body: JSON.stringify(body) });
  return { app, deps, stored, inbox, answer, refused };
}

describe('a question the app keeps itself', () => {
  it('gets its own id only where the app owns it; Aiur keeps the rest', async () => {
    expect((await asked(true)).stored()).toMatchObject({ decision_id: APP_ID, version: 1, status: 'open' });
    expect((await asked(false)).stored()).toMatchObject({ decision_id: '', status: 'open' });
    expect((await asked(undefined)).stored().decision_id).toBe('');
  });

  it('keeps a words-only question from `gm ask` as text-only', async () => {
    const { deps } = await makeChatApp(jobTable(chatJob({ kind: 'new_game', aiur: null })));
    await handleCommand(
      { ...line, payload: { ...line.payload, text_only: true } },
      {
        ...{
          jobId: JOB_ID,
          workspaceRoot: '/nonexistent',
          db: deps.db,
          sqlite: deps.sqlite,
          blobStore: deps.blobStore,
        },
        ...{ publish: vi.fn(), notify: vi.fn(), log: deps.log, appOwnsQuestions: async () => true },
      },
    );
    const row = listSince(deps.sqlite, JOB_ID, 0).find(({ kind }) => kind === 'command')!;
    expect(parseCommand(row)).toMatchObject({ decision_id: APP_ID, text_only: true });
  });

  it('is listed, answered once to the asking agent, and refuses a different second answer', async () => {
    const { app, stored, inbox, answer } = await asked(true);
    const listed = await app.request(`/api/v1/games/${GAME_ID}/commands`, { headers: as('owner') });
    expect(JSON.stringify(await listed.json())).toContain(APP_ID);

    const first = await answer(`/jobs/${JOB_ID}/commands/${CP_ID}/answer`, { option_id: 'iron' });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: 'answered', decision_id: APP_ID, option_id: 'iron' });
    expect(stored()).toMatchObject({ status: 'answered', option_id: 'iron' });
    expect(inbox()).toMatchObject({ command_id: CP_ID, decision_id: APP_ID, option_id: 'iron', status: 'answered' });
    const delivered = inbox().at;

    // The same send again (a double tap, a retry after a lost reply) is the answer already standing.
    const again = await answer(`/games/${GAME_ID}/commands/${APP_ID}/answer`, { option_id: 'iron', version: 1 });
    expect(again.status).toBe(200);
    expect(inbox().at).toBe(delivered);

    const other = await answer(`/jobs/${JOB_ID}/commands/${CP_ID}/answer`, { option_id: 'wood' });
    expect(other.status).toBe(409);
    expect(await other.json()).toEqual({ status: 'answered', by: 'other', option_id: 'iron' });
    expect(inbox()).toMatchObject({ option_id: 'iron' });
  });

  it('answers through the game route, and a stale version is told to reload', async () => {
    const { stored, inbox, answer } = await asked(true);
    const stale = await answer(`/games/${GAME_ID}/commands/${APP_ID}/answer`, { option_id: 'wood', version: 2 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ status: 'open', by: 'other' });
    expect(stored().status).toBe('open');

    const sent = await answer(`/games/${GAME_ID}/commands/${APP_ID}/answer`, {
      option_id: 'wood',
      version: 1,
      review: { likes: ['wood'], dislikes: [], notes: 'Wood fits the cave' },
    });
    expect(sent.status).toBe(200);
    expect(inbox()).toMatchObject({
      option_id: 'wood',
      status: 'answered',
      answer: 'Liked Wooden\nWood fits the cave',
    });
  });

  it('is in Needs you as well as Review, with no daemon to confirm it', async () => {
    const { app, deps } = await asked(true);
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'fixture', githubRepo: 'cave' })
      .where(eq(schema.games.id, GAME_ID))
      .run();
    const response = await app.request('/api/v1/me/tasks', { headers: as('owner') });
    expect(response.status).toBe(200);
    const { tasks } = (await response.json()) as { tasks: { command: { decision_id: string } }[] };
    expect(tasks.map(({ command }) => command.decision_id)).toContain(APP_ID);
  });

  it('lets only the people who may answer Commands answer it', async () => {
    const { app, stored } = await asked(true);
    const response = await app.request(`/api/v1/jobs/${JOB_ID}/commands/${CP_ID}/answer`, {
      method: 'POST',
      headers: { ...json, ...as('player') },
      body: JSON.stringify({ option_id: 'iron' }),
    });
    expect(response.status).toBe(403);
    expect(stored().status).toBe('open');
  });
});

describe('who may answer it (#4914)', () => {
  it('lets an administrator who does not own the game answer, and not a maker', async () => {
    const { app, stored, inbox } = await asked(true);
    const by = (user: 'sibling' | 'admin') =>
      app.request(`/api/v1/games/${GAME_ID}/commands/${APP_ID}/answer`, {
        method: 'POST',
        headers: { ...json, ...as(user) },
        body: JSON.stringify({ option_id: 'iron', version: 1 }),
      });
    // A maker who does not own this private game is refused; it is not even shown to them.
    expect((await by('sibling')).status).toBe(404);
    expect(stored().status).toBe('open');
    expect((await by('admin')).status).toBe(200);
    expect(inbox()).toMatchObject({ option_id: 'iron', status: 'answered' });
  });
});

describe('while it waits for a voice talk (#4919)', () => {
  it("opens the game's voice talk from Needs you instead of a card", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(line.at) + 60_000);
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { app, deps } = await asked(true);
    Object.assign(deps.config, { voiceTokenSecret: 'v'.repeat(32), voiceWsUrl: 'wss://voice.example.test' });
    deps.db
      .update(schema.games)
      .set({ githubOwner: 'fixture', githubRepo: 'cave' })
      .where(eq(schema.games.id, GAME_ID))
      .run();
    const { tasks } = (await (await app.request('/api/v1/me/tasks', { headers: as('owner') })).json()) as {
      tasks: { command: { decision_id: string }; question_session?: { count: number } }[];
    };
    expect(tasks.find(({ command }) => command.decision_id === APP_ID)?.question_session).toMatchObject({ count: 1 });
  });
});

describe("what reaches the asking agent's workspace", () => {
  it("reaches the app from a worker's outbox through the relay, where Aiur is off", async () => {
    const root = mkdtempSync(join(tmpdir(), 'ogm-app-relay-'));
    const workspace = join(root, 'job');
    mkdirSync(join(workspace, '.gm', 'outbox'), { recursive: true });
    const deps = makeChatDeps(jobTable(chatJob({ kind: 'new_game', aiur: null })));
    deps.config.aiurEnabled = false;
    deps.config.builderWorkspacesRoot = root;
    registerWorkspace(deps.sqlite, JOB_ID, workspace);
    writeFileSync(join(workspace, '.gm', 'outbox', 'command.jsonl'), `${JSON.stringify(line)}\n`);
    await makeApp(deps);
    await vi.waitFor(
      () => expect(listSince(deps.sqlite, JOB_ID, 0).some(({ kind }) => kind === 'command')).toBe(true),
      {
        timeout: 8000,
      },
    );
    const row = listSince(deps.sqlite, JOB_ID, 0).find(({ kind }) => kind === 'command')!;
    expect(parseCommand(row)).toMatchObject({ decision_id: APP_ID, version: 1 });
  }, 15_000);

  it('tells the asking agent it is stored, or why it never will be', async () => {
    expect((await asked(true)).inbox()).toMatchObject({ command_id: CP_ID, status: 'stored' });

    const noLink = await asked(true, { text_only: undefined, choice_kind: 'gameplay' });
    expect(noLink.refused).toBe(true);
    expect(noLink.inbox()).toMatchObject({ status: 'refused', reason: expect.stringContaining('--play-link') });

    const nothingToShow = await asked(true, { text_only: undefined });
    expect(listSince(nothingToShow.deps.sqlite, JOB_ID, 0).some(({ kind }) => kind === 'command')).toBe(false);
    expect(nothingToShow.inbox()).toMatchObject({ status: 'refused', reason: expect.stringContaining('no kind') });
  });
});

it('keeps the picture of the chosen option for the task (issue 3758)', async () => {
  const { deps, answer, stored } = await asked(true);
  const pictures = ['wood', 'iron'].map((name) => {
    const hash = `sha256:${createHash('sha256').update(name).digest('hex')}` as const;
    const media = { hash, width: 8, height: 8 };
    const { row } = insertChatRow(deps.sqlite, { jobId: JOB_ID, actor: 'agent', kind: 'image', media });
    return { hash, id: row!.id };
  });
  const command = stored();
  command.options.forEach((option, index) => (option.media_id = pictures[index]!.id));
  deps.sqlite
    .prepare("UPDATE build_chat_messages SET command_json = ? WHERE kind = 'command'")
    .run(JSON.stringify(command));
  const review = { likes: ['iron'], dislikes: [] };
  expect((await answer(`/jobs/${JOB_ID}/commands/${CP_ID}/answer`, { option_id: 'iron', review })).status).toBe(200);
  expect(decidedPictures(deps.db, GAME_ID, '12')).toMatchObject([{ hash: pictures[1]!.hash, from: 'chosen' }]);
});
