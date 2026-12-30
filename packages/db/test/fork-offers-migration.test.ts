import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { migrationsFrom } from './migration-fixtures.js';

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
    expect(migrate({ sqlite }).applied).toEqual(migrationsFrom(migration));
    expect(sqlite.prepare('SELECT * FROM fork_offers').all()).toEqual(
      oldRows.map((row) => ({
        ...(row as object),
        source_base_build_id: null,
        source_base_git_sha: null,
        source_build_id: null,
        source_git_sha: null,
        left_out: null,
        offered_commit: null,
        brought_at: null,
        contents: null,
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
