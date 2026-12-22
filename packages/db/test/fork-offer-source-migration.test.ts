import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it('preserves existing offers and records both pinned builds without cascading offer deletion', () => {
  const migration = '20261216133619_fork_offer_source.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-offer-source-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('original', 'owner', 'Original', 'listed', 'public', 't'),
        ('copy', 'maker', 'Copy', 'private', 'private', 't');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
        VALUES ('copy-main', 'copy', 'main', 'main', 2, 'active', 'maker', 't');
      INSERT INTO builds (id, game_id, branch_id, git_sha, sdk_version, save_schema_version,
        achievement_catalog_hash, status, artifact, artifact_path, created_at)
        VALUES ('build', 'copy', 'copy-main', 'source-sha', '1', 1, 'hash', 'tested', 'present', '/fixture', 't');
      INSERT INTO fork_offers (id, source_game_id, source_branch_id, from_rev, to_rev,
        target_game_id, title, offered_by, status, created_at)
        VALUES ('offer', 'copy', 'copy-main', 1, 2, 'original', 'Change', 'maker', 'offered', 't');
    `);
    expect(migrate({ sqlite }).applied).toEqual([
      migration,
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
    expect(sqlite.prepare('SELECT title, source_build_id, source_base_build_id FROM fork_offers').get()).toEqual({
      title: 'Change',
      source_build_id: null,
      source_base_build_id: null,
    });
    sqlite.exec(`UPDATE fork_offers SET source_build_id = 'build', source_base_build_id = 'build',
      source_git_sha = 'source-sha', source_base_git_sha = 'source-sha' WHERE id = 'offer'`);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    sqlite.exec("DELETE FROM builds WHERE id = 'build'");
    expect(sqlite.prepare('SELECT source_build_id, source_base_build_id FROM fork_offers').get()).toEqual({
      source_build_id: null,
      source_base_build_id: null,
    });
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
