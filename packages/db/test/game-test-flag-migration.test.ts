import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Prod already holds QA games (#2950): the QA creator is a `maker` the tooling added, with no QA marker.
it('flags the games QA accounts already own, and every one they make later', () => {
  const migration = '20261215000000_game_test_flag.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-test-flag-'));
  dirs.push(dir);
  for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    const account = (id: string, role: string, addedBy: string) => {
      sqlite
        .prepare("INSERT INTO allowed_users (email, role, added_by, added_at) VALUES (?, ?, ?, 't')")
        .run(`${id}@example.com`, role, addedBy);
      sqlite
        .prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)')
        .run(id, id, `${id}@Example.com`);
    };
    const game = (id: string, owner: string) =>
      sqlite
        .prepare(
          "INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES (?, ?, ?, 'private', 'private', 't')",
        )
        .run(id, owner, id);
    account('creator', 'maker', 'qa');
    account('health', 'maker', 'qa-health');
    account('marked', 'player', 'u-admin');
    account('person', 'admin', 'env');
    account('invited', 'player', 'u-admin:qa:run1');
    sqlite.prepare("INSERT INTO qa_users (email) VALUES ('marked@example.com')").run();
    // The stored QA creator stays one even if its allow-list row is re-added by an admin.
    account('stored', 'maker', 'u-admin');
    sqlite.prepare(`INSERT INTO app_meta (key, value) VALUES ('qa:review', '{"userId":"stored"}')`).run();
    for (const owner of ['creator', 'health', 'invited', 'marked', 'person', 'stored']) game(`old-${owner}`, owner);

    migrate({ sqlite });
    for (const owner of ['creator', 'person', 'stored']) game(`new-${owner}`, owner);

    expect(sqlite.prepare('SELECT id FROM games WHERE test = 1 ORDER BY id').pluck().all()).toEqual([
      'new-creator',
      'new-stored',
      'old-creator',
      'old-health',
      'old-invited',
      'old-marked',
      'old-stored',
    ]);
  } finally {
    sqlite.close();
  }
});
