import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations } from './migration-fixtures.js';

it('upgrades populated review data without losing it and keeps retirement history unique', () => {
  const migration = '20261218221916_review_task_lifecycle.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-task-migration-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration))
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('game', 'owner', 'Game', 'private', 'private', 't');
      INSERT INTO review_rounds (id, game_id, track, phase, category, round, ticket, sha, media, posted_at)
        VALUES ('round', 'game', 'art', 'mock', 'art', 1, '12', 'sha', '[]', 't');
      INSERT INTO reports (id, game_id, build_hash, signature, route, reproduction, reporter_id, approval, created_at)
        VALUES ('report', 'game', 'hash', 'sig', 'stored', 'wrong_behaviour', 'owner', 'pending', 't');
    `);
    const round = sqlite.prepare('SELECT * FROM review_rounds').get();
    const report = sqlite.prepare('SELECT * FROM reports').get();
    expect(migrate({ sqlite }).applied).toEqual(expectedMigrations.slice(expectedMigrations.indexOf(migration)));
    expect(sqlite.prepare('SELECT * FROM review_rounds').get()).toEqual(round);
    expect(sqlite.prepare('SELECT * FROM reports').get()).toEqual(report);
    sqlite.exec(`INSERT INTO review_task_retirements (id, game_id, kind, item_id, repo, ticket, reason, retired_at)
      VALUES ('first', 'game', 'round', 'round', 'owner/repo', '12', 'ticket_closed', 't')`);
    expect(() =>
      sqlite.exec(`INSERT INTO review_task_retirements
      (id, game_id, kind, item_id, repo, ticket, reason, retired_at)
      VALUES ('duplicate', 'game', 'round', 'round', 'owner/repo', '12', 'ticket_closed', 't')`),
    ).toThrow();
    sqlite.exec("UPDATE review_task_retirements SET restored_at = 'later' WHERE id = 'first'");
    sqlite.exec(`INSERT INTO review_task_retirements (id, game_id, kind, item_id, repo, ticket, reason, retired_at)
      VALUES ('second', 'game', 'round', 'round', 'owner/repo', '12', 'ticket_closed', 'later')`);
    expect(migrate({ sqlite }).applied).toEqual([]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
