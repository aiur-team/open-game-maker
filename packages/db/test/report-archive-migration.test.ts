import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

// Owners archive a report; there is no Decline and no "needs info" round trip to the player any more (#3386). Stored
// declined and needs-info reports must leave the owner's list as archived, and the player's pending "more details"
// notices must not surface again.
it('archives declined and needs-info reports and drops their player notices', () => {
  const migration = '20261218045650_report_archive.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-report-archive-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('g', 'owner', 'Game', 'listed', 'private', 'now');
      INSERT INTO reports (id, game_id, build_hash, signature, route, reproduction, reporter_id, approval, created_at)
        VALUES ('pending', 'g', 'b', 's', 'stored', 'wrong_behaviour', 'player', 'pending', 'now'),
               ('approved', 'g', 'b', 's', 'game_repair', 'wrong_behaviour', 'player', 'approved', 'now'),
               ('declined', 'g', 'b', 's', 'stored', 'wrong_behaviour', 'player', 'declined', 'now'),
               ('needs_info', 'g', 'b', 's', 'stored', 'wrong_behaviour', 'player', 'needs_info', 'now'),
               ('editor', 'g', 'b', 's', 'stored', 'wrong_behaviour', 'owner', NULL, 'now');
      INSERT INTO notifications (id, user_id, kind, title, body, created_at)
        VALUES ('n_info', 'player', 'report.needs_info', 'More details needed', 'Please file another', 'now'),
               ('n_build', 'player', 'build.done', 'Build', 'Ready', 'now');
    `);
    copyFileSync(join(MIGRATIONS_DIR, migration), join(dir, migration));
    expect(migrate({ sqlite, dir }).applied).toEqual([migration]);
    expect(sqlite.prepare('SELECT id, approval FROM reports ORDER BY id').all()).toEqual([
      { id: 'approved', approval: 'approved' },
      { id: 'declined', approval: 'archived' },
      { id: 'editor', approval: null },
      { id: 'needs_info', approval: 'archived' },
      { id: 'pending', approval: 'pending' },
    ]);
    expect(sqlite.prepare('SELECT id FROM notifications').all()).toEqual([{ id: 'n_build' }]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
