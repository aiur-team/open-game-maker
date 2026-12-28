import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import {
  chatWorkSnapshot,
  isQuestionStored,
  newChatWork,
  qaChatGameOwner,
  talkWorkSnapshot,
  withChatAuditLocks,
} from '../src/qa-chat-audit.js';
import { CheckUnavailable } from '../src/qa-executor-access.js';

const execFile = vi.hoisted(() => vi.fn());
const acquireSlot = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));
vi.mock('@ogm/gm-verify', () => ({ acquireSlot }));

const repo = 'owner/games';

function fixture() {
  const path = join(testTempDir('qa-chat-audit-'), 'ogm.sqlite3');
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE games (id TEXT, owner_id TEXT, slug TEXT, github_owner TEXT, github_repo TEXT, test INTEGER);
    CREATE TABLE app_meta (key TEXT, value TEXT);
    CREATE TABLE jobs (id TEXT, game_id TEXT, aiur_repo TEXT, aiur_issue_number INTEGER);
    CREATE TABLE job_tickets (job_id TEXT, repo TEXT, issue_number INTEGER);
    INSERT INTO games VALUES ('qa-game', 'qa-user', 'qa-review', 'owner', 'games', 1),
      ('other-game', 'other-user', 'other', 'owner', 'games', 0),
      ('other-test-game', 'qa-user', 'another-test', 'owner', 'games', 1);
    INSERT INTO app_meta VALUES ('qa:review', '{"gameId":"qa-game","userId":"qa-user"}');
    INSERT INTO jobs VALUES ('old-job', 'qa-game', 'owner/games', 1),
      ('unrelated-job', 'other-game', 'owner/games', 3);
    INSERT INTO job_tickets VALUES ('old-job', 'owner/games', 2), ('unrelated-job', 'owner/games', 4);
  `);
  db.close();
  return path;
}

function execute(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

beforeEach(() => {
  execFile.mockReset();
  execFile.mockImplementation((_command, args: string[], _options, callback) => {
    const issues = args.includes('labels=game:qa-review') ? '1\n5\n' : '1\n5\n99\n';
    callback(null, { stdout: issues });
  });
});

it('audits only the shared preview QA game and catches labelled or job-linked tickets', async () => {
  const database = fixture();
  const before = await chatWorkSnapshot(database, [repo], 'qa-game');
  expect(before).toEqual({ jobs: ['old-job'], tickets: [`${repo}#1`, `${repo}#5`, `${repo}#2`] });
  expect(execFile).toHaveBeenCalledWith(
    'gh',
    expect.arrayContaining(['--paginate', 'state=all', 'labels=game:qa-review']),
    expect.anything(),
    expect.any(Function),
  );

  execute(
    database,
    `
    INSERT INTO jobs VALUES ('new-other', 'other-game', 'owner/games', 8);
    INSERT INTO job_tickets VALUES ('new-other', 'owner/games', 9);
  `,
  );
  expect(newChatWork(before, await chatWorkSnapshot(database, [repo], 'qa-game'))).toEqual({ jobs: 0, tickets: 0 });

  execute(
    database,
    `
    INSERT INTO jobs VALUES ('new-qa', 'qa-game', NULL, NULL);
    INSERT INTO job_tickets VALUES ('new-qa', 'owner/games', 10);
  `,
  );
  expect(newChatWork(before, await chatWorkSnapshot(database, [repo], 'qa-game'))).toEqual({ jobs: 1, tickets: 1 });
});

it('names GitHub’s reason when the issues can’t be read, so a used-up limit is no broken chat', async () => {
  const stderr = 'gh: You have exceeded a secondary rate limit (HTTP 403)\nmore text';
  execFile.mockImplementation((_command, _args, _options, callback) =>
    callback(Object.assign(new Error('x'), { stderr })),
  );
  await expect(chatWorkSnapshot(fixture(), [repo], 'qa-game')).rejects.toThrow(
    'could not read the tracker issue IDs (gh: You have exceeded a secondary rate limit (HTTP 403))',
  );
});

it('refuses a game outside the registered QA maker or a misconfigured tracker before reading issues', async () => {
  const database = fixture();
  expect(qaChatGameOwner(database, 'qa-game')).toBe('qa-user');
  expect(() => qaChatGameOwner(database, 'other-game')).toThrow('own test game');
  expect(() => qaChatGameOwner(database, 'other-test-game')).toThrow('own test game');
  await expect(chatWorkSnapshot(database, ['owner/other'], 'qa-game')).rejects.toThrow('repository is missing');
  execute(database, "UPDATE games SET test = 0 WHERE id = 'qa-game'");
  expect(() => qaChatGameOwner(database, 'qa-game')).toThrow('own test game');
  execute(database, "UPDATE games SET test = 1 WHERE id = 'qa-game'");
  execute(database, "UPDATE games SET owner_id = 'other-user' WHERE id = 'qa-game'");
  await expect(chatWorkSnapshot(database, [repo], 'qa-game')).rejects.toThrow('own test game');
  expect(execFile).not.toHaveBeenCalled();
});

it('retains the full job and tracker snapshot for a legacy isolated instance', async () => {
  const database = fixture();
  expect(await chatWorkSnapshot(database, [repo])).toEqual({
    jobs: ['old-job', 'unrelated-job'],
    tickets: [`${repo}#1`, `${repo}#5`, `${repo}#99`],
  });
  expect(execFile.mock.calls[0]?.[1]).not.toContain('labels=game:qa-review');
});

it("counts any game, job or ticket New Game Talk gives its maker, and nobody else's", () => {
  const database = fixture();
  execute(
    database,
    `
    ALTER TABLE jobs ADD COLUMN creator_id TEXT;
    UPDATE jobs SET creator_id = 'qa-user' WHERE id = 'old-job';
    CREATE TABLE game_drafts (creator_id TEXT, ticket_repo TEXT, ticket_number INTEGER);
    INSERT INTO game_drafts VALUES ('qa-user', NULL, NULL);
  `,
  );
  const before = talkWorkSnapshot(database, 'qa-user');
  const added = (sql: string) => {
    execute(database, sql);
    return newChatWork(before, talkWorkSnapshot(database, 'qa-user'));
  };
  expect(
    added(`INSERT INTO games VALUES ('theirs', 'other-user', 'theirs', 'owner', 'games', 0);
           INSERT INTO jobs VALUES ('their-job', 'theirs', NULL, NULL, 'other-user');
           INSERT INTO game_drafts VALUES ('other-user', 'owner/games', 20);`),
  ).toEqual({ jobs: 0, tickets: 0 });
  expect(added(`INSERT INTO games VALUES ('made', 'qa-user', 'made', 'owner', 'games', 0);`)).toMatchObject({
    jobs: 1,
  });
  expect(
    added(`INSERT INTO jobs VALUES ('new-job', 'made', NULL, NULL, 'qa-user');
           INSERT INTO job_tickets VALUES ('new-job', 'owner/games', 21);`),
  ).toEqual({ jobs: 2, tickets: 1 });
  expect(added(`INSERT INTO game_drafts VALUES ('qa-user', 'owner/games', 22);`)).toEqual({ jobs: 2, tickets: 2 });
});

it('knows whether the API has stored a question', () => {
  const database = fixture();
  const question = "Can you read this message? Please reply with just QA-1. Don't change anything.";
  execute(
    database,
    "CREATE TABLE game_conversation_turns (message TEXT); INSERT INTO game_conversation_turns VALUES ('An older one')",
  );
  expect(isQuestionStored(database, question)).toBe(false);
  execute(database, `INSERT INTO game_conversation_turns VALUES ('${question.replaceAll("'", "''")}')`);
  expect(isQuestionStored(database, question)).toBe(true);
});

it('holds both fixture locks for the entire audit and releases them on failure', async () => {
  const releaseReview = vi.fn();
  const releaseVoice = vi.fn();
  acquireSlot.mockReset();
  acquireSlot.mockResolvedValueOnce({ release: releaseReview }).mockResolvedValueOnce({ release: releaseVoice });
  const run = vi.fn(async () => {
    expect(acquireSlot).toHaveBeenCalledTimes(2);
    expect(releaseReview).not.toHaveBeenCalled();
    expect(releaseVoice).not.toHaveBeenCalled();
    throw new Error('chat failed');
  });
  const dir = testTempDir('qa-chat-locks-');
  await expect(withChatAuditLocks(dir, 100, run)).rejects.toThrow('chat failed');
  expect(acquireSlot).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ runtimeDir: join(dir, 'qa-review-e2e-lock') }),
  );
  expect(acquireSlot).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ runtimeDir: join(dir, 'qa-voice-e2e-lock') }),
  );
  expect(releaseReview).toHaveBeenCalledOnce();
  expect(releaseVoice).toHaveBeenCalledOnce();
  releaseReview.mockClear();
  run.mockClear();
  acquireSlot
    .mockResolvedValueOnce({ release: releaseReview })
    .mockRejectedValueOnce(new Error('no free capture slot'));
  await expect(withChatAuditLocks(dir, 100, run)).rejects.toBeInstanceOf(CheckUnavailable);
  expect(run).not.toHaveBeenCalled();
  expect(releaseReview).toHaveBeenCalledOnce();
});
