import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

const testFlagMigration = '20261215000000_game_test_flag.sql';
const migrationsAfterTestFlag = [
  '20261215000001_release_changelog.sql',
  '20261215000002_release_changelog_backfills.sql',
  '20261215144259_game_conversation.sql',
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

  expect(testFlag.prevId).toBe(fork.id);
  expect(changelog.prevId).toBe(testFlag.id);
  expect(backfills.prevId).toBe(changelog.id);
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
    expect(migrate({ sqlite }).applied).toEqual(migrationsAfterTestFlag);
    expect(sqlite.prepare('SELECT * FROM fork_offers').all()).toEqual(offers);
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
