import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it('removes the preference while preserving game data, children, and triggers', () => {
  const migration = '20261201190859_remove_ai_asset_preference.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-remove-ai-pref-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration))
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES ('f', 'Family', 'u', '2026-01-01');
      INSERT INTO games (id, family_id, owner_id, title, visibility, repo_visibility, allow_ai_generated_assets, created_at)
        VALUES ('g', 'f', 'u', 'Game', 'private', 'private', 0, '2026-01-01');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
        VALUES ('b', 'g', 'main', 'refs/heads/main', 0, 'active', 'u', '2026-01-01');
      INSERT INTO game_drafts (id, family_id, creator_id, choices, allow_ai_generated_assets, status, game_id, created_at, updated_at, expires_at)
        VALUES ('d', 'f', 'u', '{}', 0, 'promoted', 'g', '2026-01-01', '2026-01-01', '2027-01-01');
    `);
    copyFileSync(join(MIGRATIONS_DIR, migration), join(dir, migration));
    expect(migrate({ sqlite, dir }).applied).toEqual([migration]);
    expect(sqlite.prepare('SELECT id, title FROM games').all()).toEqual([{ id: 'g', title: 'Game' }]);
    expect(sqlite.prepare('SELECT game_id FROM branches').all()).toEqual([{ game_id: 'g' }]);
    expect(sqlite.prepare('SELECT game_id FROM game_drafts').all()).toEqual([{ game_id: 'g' }]);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() => sqlite.prepare("UPDATE games SET forked_from_game_id = 'other' WHERE id = 'g'").run()).toThrow(
      /fork provenance is immutable/,
    );
    expect(sqlite.pragma('table_info(games)')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'allow_ai_generated_assets' })]),
    );
    expect(sqlite.pragma('table_info(game_drafts)')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'allow_ai_generated_assets' })]),
    );
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
