import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it.each([false, true])('renames offers and preserves existing foreign key violations: %s', (hasOrphan) => {
  const migration = '20261214154816_fork_offers.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-fork-offers-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('original', 'u1', 'Original', 'listed', 'public', 't'),
        ('copy', 'u2', 'Copy', 'private', 'private', 't');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
        VALUES ('copy-main', 'copy', 'main', 'refs/heads/main', 3, 'active', 'u2', 't');
      INSERT INTO variant_offers
        (id, source_game_id, source_branch_id, from_rev, to_rev, target_game_id, title, offered_by, status, created_at)
        VALUES ('offer', 'copy', 'copy-main', 1, 3, 'original', 'Gravity', 'u2', 'offered', 't');
    `);
    if (hasOrphan) {
      sqlite.pragma('foreign_keys = OFF');
      sqlite.exec(`
        INSERT INTO variant_offers
          (id, source_game_id, source_branch_id, from_rev, to_rev, target_game_id, title, offered_by, status, created_at)
          VALUES ('orphan', 'copy', 'copy-main', 1, 3, 'missing', 'Gravity', 'u2', 'offered', 't');
      `);
      sqlite.pragma('foreign_keys = ON');
    }
    const oldRows = sqlite.prepare('SELECT * FROM variant_offers').all();
    const oldViolations = sqlite.pragma('foreign_key_check') as { table: string; parent: string }[];
    expect(migrate({ sqlite }).applied).toEqual([
      migration,
      '20261215000000_game_test_flag.sql',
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
    ]);
    expect(sqlite.prepare('SELECT * FROM fork_offers').all()).toEqual(
      oldRows.map((row) => ({
        ...(row as object),
        source_base_build_id: null,
        source_base_git_sha: null,
        source_build_id: null,
        source_git_sha: null,
      })),
    );
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'variant_offers%'").all()).toEqual([]);
    const violations = sqlite.pragma('foreign_key_check') as { table: string; parent: string }[];
    expect(violations.map(({ table, parent }) => ({ table, parent }))).toEqual(
      oldViolations.map(({ parent }) => ({ table: 'fork_offers', parent })),
    );
    expect(() => sqlite.prepare('UPDATE fork_offers SET from_rev = 0').run()).toThrow(/fork_offers_range_check/);
    sqlite.prepare("DELETE FROM games WHERE id = 'copy'").run();
    expect(sqlite.prepare('SELECT count(*) FROM fork_offers').pluck().get()).toBe(0);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
