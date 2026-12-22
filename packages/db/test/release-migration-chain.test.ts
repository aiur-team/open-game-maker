import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

const testFlagMigration = '20261215000000_game_test_flag.sql';
const remainingMigrations = [
  '20261215000001_release_changelog.sql',
  '20261215000002_release_changelog_backfills.sql',
  '20261215205305_game_imports.sql',
  '20261215205306_game_conversation.sql',
  '20261216133619_fork_offer_source.sql',
  '20261218045650_report_archive.sql',
  '20261218065036_agent_defaults.sql',
  '20261218195219_game_conversation_turn_answer.sql',
  '20261218221916_review_task_lifecycle.sql',
  '20261219023208_work_events.sql',
  '20261219093150_executor_messages.sql',
  '20261220074408_game_conversation_uploads.sql',
  '20261220182749_draft_turn_charges.sql',
  '20261221021119_new_game_backgrounds.sql',
  '20261221045427_game_promotions.sql',
  '20261222065720_published_designs.sql',
];

it('chains the changelog snapshots after the game test flag without reverting earlier schemas', () => {
  const snapshot = (stamp: string) =>
    JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'meta', `${stamp}_snapshot.json`), 'utf8')) as {
      id: string;
      prevId: string;
      tables: Record<string, unknown>;
      _meta: unknown;
    };
  const fork = snapshot('20261214154816');
  const testFlag = snapshot('20261215000000');
  const changelog = snapshot('20261215000001');
  const backfills = snapshot('20261215000002');
  const imports = snapshot('20261215205305');
  const conversation = snapshot('20261215205306');
  const offers = snapshot('20261216133619');

  expect(testFlag.prevId).toBe(fork.id);
  expect(changelog.prevId).toBe(testFlag.id);
  expect(backfills.prevId).toBe(changelog.id);
  expect(imports.prevId).toBe(backfills.id);
  expect(conversation.prevId).toBe(imports.id);
  expect(offers.prevId).toBe(conversation.id);
  expect(conversation.tables.game_imports).toEqual(imports.tables.game_imports);
  expect(conversation.tables).toHaveProperty('game_conversation_turns');
  expect(conversation.tables).toHaveProperty('game_conversation_changes');
  for (const next of [changelog, backfills]) {
    expect(next.tables.fork_offers).toEqual(fork.tables.fork_offers);
    expect(next.tables.games).toEqual(testFlag.tables.games);
    expect(next.tables).not.toHaveProperty('variant_offers');
    expect(next._meta).toEqual(fork._meta);
  }
});

it('upgrades a database already on the test flag and preserves offers and QA tagging', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-release-chain-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter(
      (name) => name.endsWith('.sql') && name <= testFlagMigration,
    )) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('original', 'u1', 'Original', 'listed', 'public', 't'),
        ('copy', 'u2', 'Copy', 'private', 'private', 't');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
        VALUES ('copy-main', 'copy', 'main', 'refs/heads/main', 3, 'active', 'u2', 't');
      INSERT INTO fork_offers
        (id, source_game_id, source_branch_id, from_rev, to_rev, target_game_id, title, offered_by, status, created_at)
        VALUES ('offer', 'copy', 'copy-main', 1, 3, 'original', 'Gravity', 'u2', 'offered', 't');
      UPDATE games SET test = 1 WHERE id = 'original';
      INSERT INTO allowed_users (email, role, added_by, added_at) VALUES ('qa@example.com', 'maker', 'qa', 't');
      INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
        VALUES ('qa', 'QA', 'qa@example.com', 1, 0, 0);
    `);
    const offers = sqlite.prepare('SELECT * FROM fork_offers').all();
    expect(migrate({ sqlite }).applied).toEqual(remainingMigrations);
    expect(sqlite.prepare('SELECT * FROM fork_offers').all()).toEqual(
      offers.map((row) => ({
        ...(row as object),
        source_base_build_id: null,
        source_base_git_sha: null,
        source_build_id: null,
        source_git_sha: null,
      })),
    );
    expect(sqlite.prepare("SELECT test FROM games WHERE id = 'original'").pluck().get()).toBe(1);
    sqlite.exec(`INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
      VALUES ('new-qa', 'qa', 'QA game', 'private', 'private', 't')`);
    expect(sqlite.prepare("SELECT test FROM games WHERE id = 'new-qa'").pluck().get()).toBe(1);
    expect(
      sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'release_changelog_backfills'").get(),
    ).toBeTruthy();
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(migrate({ sqlite }).applied).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('upgrades from game imports without changing existing imports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-import-chain-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter(
      (name) => name.endsWith('.sql') && name <= '20261215205305_game_imports.sql',
    )) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO game_imports (id, requested_by, idempotency_key, request, view, revision)
      VALUES ('import', 'user', 'key', '{}', '{}', 0);
    `);

    expect(migrate({ sqlite }).applied).toEqual([
      '20261215205306_game_conversation.sql',
      '20261216133619_fork_offer_source.sql',
      '20261218045650_report_archive.sql',
      '20261218065036_agent_defaults.sql',
      '20261218195219_game_conversation_turn_answer.sql',
      '20261218221916_review_task_lifecycle.sql',
      '20261219023208_work_events.sql',
      '20261219093150_executor_messages.sql',
      '20261220074408_game_conversation_uploads.sql',
      '20261220182749_draft_turn_charges.sql',
      '20261221021119_new_game_backgrounds.sql',
      '20261221045427_game_promotions.sql',
      '20261222065720_published_designs.sql',
    ]);
    expect(sqlite.prepare('SELECT id, revision FROM game_imports').all()).toEqual([{ id: 'import', revision: 0 }]);
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'game_conversation_turns'").get()).toBeTruthy();
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('game', 'user', 'Game', 'private', 'private', 't');
      INSERT INTO game_conversation_turns (id, game_id, user_id, scope, request_id, message, sent_at)
        VALUES ('turn', 'game', 'user', 'edit:main', 'request', 'Hi', 't');
    `);
    const cursor = () =>
      sqlite.prepare('SELECT seq FROM game_conversation_changes WHERE turn_id = ?').pluck().get('turn');
    const initial = cursor() as number;
    expect(() =>
      sqlite.transaction(() => {
        sqlite.prepare('UPDATE game_conversation_turns SET reply = ? WHERE id = ?').run('Hi back', 'turn');
        throw new Error('rollback');
      })(),
    ).toThrow('rollback');
    expect(cursor()).toBe(initial);
    sqlite.prepare('UPDATE game_conversation_turns SET reply = ? WHERE id = ?').run('Hi back', 'turn');
    expect(cursor()).toBeGreaterThan(initial);
    sqlite.prepare('DELETE FROM games WHERE id = ?').run('game');
    expect(cursor()).toBeUndefined();
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(migrate({ sqlite }).applied).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('preserves turns written by the earlier unmerged conversation migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-conversation-upgrade-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter(
      (name) => name.endsWith('.sql') && name <= '20261215000002_release_changelog_backfills.sql',
    )) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    writeFileSync(
      join(dir, '20261215144259_game_conversation.sql'),
      `CREATE TABLE game_conversation_turns (
        seq INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, id TEXT NOT NULL, game_id TEXT NOT NULL,
        user_id TEXT NOT NULL, scope TEXT NOT NULL, request_id TEXT NOT NULL, message TEXT NOT NULL,
        sent_at TEXT NOT NULL, reply TEXT, replied_at TEXT, proposal_json TEXT, job_id TEXT, admission_error TEXT,
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX game_conversation_turns_id_unique ON game_conversation_turns (id);
      CREATE UNIQUE INDEX game_conversation_request ON game_conversation_turns (game_id, user_id, scope, request_id);
      CREATE INDEX game_conversation_history ON game_conversation_turns (game_id, user_id, scope, seq);`,
    );
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('game', 'user', 'Game', 'private', 'private', 't');
      INSERT INTO game_conversation_turns (seq, id, game_id, user_id, scope, request_id, message, sent_at, reply)
        VALUES (10, 'turn', 'game', 'user', 'edit:main', 'request', 'Hi', 't', 'Hello'),
          (50, 'later-turn', 'game', 'user', 'edit:main', 'later-request', 'Later', 't', 'Later reply');
    `);

    expect(migrate({ sqlite }).applied).toEqual([
      '20261215205305_game_imports.sql',
      '20261215205306_game_conversation.sql',
      '20261216133619_fork_offer_source.sql',
      '20261218045650_report_archive.sql',
      '20261218065036_agent_defaults.sql',
      '20261218195219_game_conversation_turn_answer.sql',
      '20261218221916_review_task_lifecycle.sql',
      '20261219023208_work_events.sql',
      '20261219093150_executor_messages.sql',
      '20261220074408_game_conversation_uploads.sql',
      '20261220182749_draft_turn_charges.sql',
      '20261221021119_new_game_backgrounds.sql',
      '20261221045427_game_promotions.sql',
      '20261222065720_published_designs.sql',
    ]);
    expect(sqlite.prepare('SELECT message, reply FROM game_conversation_turns WHERE id = ?').get('turn')).toEqual({
      message: 'Hi',
      reply: 'Hello',
    });
    expect(sqlite.prepare('SELECT seq, turn_id FROM game_conversation_changes ORDER BY seq').all()).toEqual([
      { seq: 10, turn_id: 'turn' },
      { seq: 50, turn_id: 'later-turn' },
    ]);
    expect(sqlite.prepare('SELECT turn_id FROM game_conversation_changes WHERE seq > ?').all(10)).toEqual([
      { turn_id: 'later-turn' },
    ]);
    sqlite.prepare('UPDATE game_conversation_turns SET reply = ? WHERE id = ?').run('Updated', 'turn');
    expect(sqlite.prepare('SELECT seq FROM game_conversation_changes WHERE turn_id = ?').pluck().get('turn')).toBe(51);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(migrate({ sqlite }).applied).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('refuses an unexpected cursor table and rolls back the conversation migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-cursor-collision-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter(
      (name) => name.endsWith('.sql') && name <= '20261215205305_game_imports.sql',
    )) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      CREATE TABLE game_conversation_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, turn_id TEXT NOT NULL);
      CREATE UNIQUE INDEX game_conversation_changes_turn_id_unique ON game_conversation_changes (turn_id);
    `);
    expect(() => migrate({ sqlite })).toThrow(/game_conversation_changes.*already exists/);
    expect(
      sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'game_conversation_turns'").get(),
    ).toBeUndefined();
    expect(
      sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'game_conversation_changes'").get(),
    ).toBeTruthy();
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
