import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AiurClient } from '@ogm/aiur-client';
import { createRunLogHistory, workFacts } from '@ogm/builder';
import type { WorkRunner } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { insertChatRow } from '../../src/build-chat/store.js';
import { answerRound, postRound } from '../../src/review-rounds/store.js';
import { linkObservedReviewCommand } from '../../src/review-rounds/task-links.js';
import { recordReview } from '../../src/reviews/store.js';
import { asUser, installUsers, makeApp, makeDeps, lookupIn } from '../helpers.js';

// #3518: a task's chat loads the worker's whole story from its run logs, through the work runner, with aiur off.
const ids = {
  owner: 'u_35180000-0000-4000-8000-000000000001',
  editor: 'u_35180000-0000-4000-8000-000000000002',
  game: 'g_35180000-0000-4000-8000-000000000001',
};
const AT = '2026-12-18T09:00:00.000Z';
const HOME = '/home/planted-user';
const WORKSPACE = `${HOME}/.aiur/w/fixture/shared/12`;
const SECRET = 'ghp_PLANTEDTOKEN0123456789abcdefghijkl';
const unreachable = new Proxy({} as AiurClient, {
  get: (_target, name) => () => {
    throw new Error(`aiur called: ${String(name)}`);
  },
});
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// Three finished runs of ticket 12, no creator messages; the agent speaks once per step it takes.
function runLogs(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-history-'));
  dirs.push(dir);
  const folder = join(dir, 'core-12');
  mkdirSync(folder);
  writeFileSync(join(folder, 'prepare.log'), `workspace=${WORKSPACE}\n`);
  const rows: string[] = [];
  for (const [run, hour] of [10, 11, 12].entries()) {
    const stamp = `20261218T${hour}0000Z`;
    const lines = Array.from({ length: 30 }, (_, index) => {
      // The final line is later in the same second as the launcher's recorded end.
      const at = `2026-12-18T${hour}:${String(index + 1).padStart(2, '0')}:00.${index === 29 ? '825' : '000'}Z`;
      const text =
        index === 0
          ? `Run ${run + 1} begins. Token ${SECRET} in ${WORKSPACE}/notes.md`
          : `Run ${run + 1} line ${index}`;
      return JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text }] } });
    });
    lines.push(
      JSON.stringify({
        type: 'user',
        timestamp: `2026-12-18T${hour}:30:00.900Z`,
        message: { content: [{ type: 'tool_result', content: 'RAW OUTPUT' }] },
      }),
    );
    writeFileSync(join(folder, `run-${stamp}.jsonl`), lines.join('\n'));
    rows.push(`${stamp}\tcold\t2026-12-18T${hour}:00:00Z\t2026-12-18T${hour}:30:00Z\t0\tclaude:s`);
  }
  writeFileSync(join(folder, 'runs.tsv'), rows.join('\n') + '\n');
  return dir;
}

async function setup() {
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  installUsers(deps, [
    { kind: 'user', userId: ids.owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
    { kind: 'user', userId: ids.editor, platformRole: 'none', capability: 'creator', email: 'e@example.test' },
  ]);
  deps.db
    .insert(schema.user)
    .values({
      id: ids.editor,
      email: 'e@example.test',
      name: 'Editor',
      emailVerified: true,
      createdAt: new Date(AT),
      updatedAt: new Date(AT),
    })
    .run();
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.owner,
      title: 'Blobs',
      slug: 'blobs',
      githubOwner: 'fixture',
      githubRepo: 'shared',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: AT,
    })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId: ids.game, email: 'e@example.test', access: 'edit', updatedBy: ids.owner, updatedAt: AT })
    .run();
  const issue = { title: 'Finished task', labels: ['game:blobs'], state: 'closed' as const };
  const runner = {
    read: vi.fn(async () =>
      workFacts({ state: 'closed', stateReason: 'completed', labels: issue.labels, updatedAt: AT, openBlockers: 0 }),
    ),
    message: vi.fn(),
    file: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
    history: createRunLogHistory(runLogs()),
  } as unknown as WorkRunner;
  deps.registry.workRunner = runner;
  deps.registry.trackerTickets = async (_repo, state) => ({
    stale: false,
    tickets:
      state === 'closed'
        ? [
            {
              ticket: '12',
              title: issue.title,
              labels: issue.labels,
              closedAt: AT,
              updatedAt: AT,
              outcome: 'Completed',
              url: '',
            },
          ]
        : [],
  });
  deps.registry.trackerTicket = lookupIn(deps.registry.trackerTickets);
  deps.registry.ticketConversation = async () => [];
  deps.aiurClientForGame = vi.fn(async () => unreachable);
  const { app } = await makeApp(deps);
  const get = async (query = '', user = ids.owner) => {
    const response = await app.request(`/api/v1/games/${ids.game}/tickets/12/conversation${query}`, {
      headers: asUser(user),
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        messages: { id: string; text: string; at?: string; kind?: string; actor?: string }[];
        older?: string;
        workerUnavailable?: boolean;
      },
    };
  };
  return { deps, get };
}

// An answered Command also sets its round's verdict, and the chat must not say the same answer twice.
it('says an answer once when its round holds the verdict too', async () => {
  const { deps, get } = await setup();
  const at = '2026-12-18T13:00:00.000Z';
  const decision_id = 'dec_0123456789abcdef';
  postRound(deps.db, {
    id: 'round',
    gameId: ids.game,
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 2,
    ticket: '12',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: AT,
  });
  linkObservedReviewCommand(deps.db, ids.game, 'fixture/shared', 'daemon', {
    ticket: '12',
    review_round_id: 'round',
    decision_id,
    version: 1,
  });
  recordReview(deps.db, {
    gameId: ids.game,
    command: {
      game_id: ids.game,
      job_id: null,
      ticket: '12',
      command_id: decision_id,
      decision_id,
      title: 'Forest',
      question: 'Which?',
      version: 1,
      blocking: false,
      opened_at: AT,
      options: [{ id: 'a', label: 'Option A' }],
    },
    optionId: 'a',
    review: { likes: ['a'], dislikes: [] },
    at,
  });
  answerRound(deps.db, ids.game, 'round', { verdict: 'approved', notes: null, source: 'command', at });
  const { body } = await get();
  expect(body.messages.filter(({ actor }) => actor === 'creator').map(({ text }) => text)).toEqual(['Liked Option A']);
});

describe("a task's chat history from its run logs", () => {
  it('opens at the newest lines and pages back to the start of the first run', async () => {
    const { get } = await setup();
    const first = await get();
    expect(first.status).toBe(200);
    expect(first.body.workerUnavailable).toBe(false);
    expect(first.body.messages).toHaveLength(60);
    expect(first.body.messages.at(-1)).toMatchObject({ text: 'Finished this run', kind: 'step' });
    const seen = [...first.body.messages];
    let older = first.body.older;
    while (older) {
      const page = await get(`?before=${older}`);
      expect(page.status).toBe(200);
      seen.unshift(...page.body.messages);
      older = page.body.older;
    }
    // 3 runs × (start + 30 messages + finish), each line once, in time order.
    expect(seen).toHaveLength(96);
    expect(new Set(seen.map(({ id }) => id)).size).toBe(96);
    expect(seen[0]).toMatchObject({ text: 'Started work', kind: 'step' });
    expect(seen[1]!.text).toBe('Run 1 begins. Token [hidden] in notes.md');
    expect(seen.map(({ at }) => at)).toEqual([...seen.map(({ at }) => at)].sort());
    for (const run of [1, 2, 3]) {
      const closing = seen.findIndex(({ text }) => text === `Run ${run} line 29`);
      expect(seen[closing + 1]).toMatchObject({ text: 'Finished this run', kind: 'step' });
    }
    const body = JSON.stringify(seen);
    for (const leak of [SECRET, HOME, '.aiur', 'RAW OUTPUT']) expect(body).not.toContain(leak);
  });

  it('pages from the end of a run back to its closing message in the same second', async () => {
    const { get } = await setup();
    const newest = await get('?limit=1');
    expect(newest.body.messages).toEqual([expect.objectContaining({ text: 'Finished this run' })]);
    expect(newest.body.older).toBeTruthy();
    const older = await get(`?limit=1&before=${newest.body.older}`);
    expect(older.body.messages).toEqual([expect.objectContaining({ text: 'Run 3 line 29' })]);
  });

  it('places the creator messages among the worker lines', async () => {
    const { deps, get } = await setup();
    insertChatRow(deps.sqlite, {
      id: 'msg-1',
      jobId: `ticket:${ids.game}:fixture/shared:12`,
      actor: 'creator',
      kind: 'text',
      text: 'Make it bluer',
      at: '2026-12-18T12:20:30.000Z',
    });
    const all = (await get('?limit=200')).body.messages.map(({ text }) => text);
    expect(all.slice(all.indexOf('Make it bluer') - 1, all.indexOf('Make it bluer') + 2)).toEqual([
      'Run 3 line 19',
      'Make it bluer',
      'Run 3 line 20',
    ]);
  });

  it("is the owner's: another editor sees the chat without the run history", async () => {
    const { get } = await setup();
    const editor = await get('', ids.editor);
    expect(editor.status).toBe(200);
    expect(editor.body.messages).toEqual([]);
  });

  it('says worker updates are unavailable when the run logs cannot be read, and still shows the rest', async () => {
    const { deps, get } = await setup();
    insertChatRow(deps.sqlite, {
      id: 'msg-2',
      jobId: `ticket:${ids.game}:fixture/shared:12`,
      actor: 'creator',
      kind: 'text',
      text: 'Still there',
    });
    (deps.registry.workRunner as { history?: unknown }).history = async () => {
      throw new Error('unreadable');
    };
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.workerUnavailable).toBe(true);
    expect(body.messages.map(({ text }) => text)).toEqual(['Still there']);
  });

  it('refuses a malformed cursor or page size', async () => {
    const { get } = await setup();
    expect((await get('?before=not-a-cursor')).status).toBe(400);
    expect((await get('?limit=0')).status).toBe(400);
    expect((await get('?limit=500')).status).toBe(400);
  });
});
