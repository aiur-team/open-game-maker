import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-budget-migration-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Budgets stop being per family (core#2272): nothing an admin configured or a creator spent may be lost.
it('carries budget settings, allowances, ledger and draft charges over to per-account budgets', () => {
  const migration = '20261210013602_budget_settings.sql';
  const dir = tempDir();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES
        ('big', 'Weaver', 'u1', '2026-01-01'), ('small', 'QA', 'u2', '2026-01-01');
      INSERT INTO games (id, family_id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('g1', 'big', 'u1', 'One', 'listed', 'private', '2026-01-01'),
        ('g2', 'big', 'u1', 'Two', 'listed', 'private', '2026-01-01'),
        ('g3', 'small', 'u2', 'Three', 'listed', 'private', '2026-01-01');
      INSERT INTO family_budget_settings
        (family_id, reset_zone, unit_label, micro_usd_per_unit, platform_cap_micro_usd, slots_new_game, slots_edit,
         hard_cap_multiplier) VALUES
        ('small', 'UTC', 'stars', 50000, 1000, 2, 2, 2),
        ('big', 'America/Los_Angeles', 'energy', 100000, NULL, 1, 3, 1);
      INSERT INTO allowances (family_id, user_id, daily_micro_usd) VALUES
        ('big', 'u1', 500000), ('small', 'u1', 900000), ('big', 'u2', 300000);
      INSERT INTO jobs
        (id, game_id, branch_id, family_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
         hard_cap_micro_usd, usage_micro_usd, created_at, updated_at, released_at) VALUES
        ('j1', 'g1', 'main', 'big', 'u1', 'feature', 3, 'done', 'now', 'edit', '{}', '{}', 9000000, 0, 't', 't', 't');
      INSERT INTO budget_ledger (id, family_id, user_id, job_id, kind, amount_micro_usd, at, day_key) VALUES
        ('l1', 'big', 'u1', 'j1', 'reservation', 700, 't', '2026-12-09'),
        ('l2', 'big', 'u1', 'j1', 'usage', 300, 't', '2026-12-09');
      INSERT INTO draft_budget (draft_id, family_id, user_id, cap_micro_usd, started_at) VALUES
        ('d1', 'small', 'u2', 400, '2026-12-09T00:00:00.000Z');
    `);
    expect(migrate({ sqlite }).applied).toEqual([
      migration,
      '20261210013621_budget_per_account.sql',
      '20261210014724_play_room_invitations.sql',
      '20261210024138_drop_family_columns.sql',
      '20261210041448_drop_families.sql',
      '20261210221222_variant_offers.sql',
      '20261211004418_play_snapshots.sql',
      '20261212122110_devices.sql',
      '20261213020817_snapshot_playable_build.sql',
      '20261213035613_room_share_codes.sql',
      '20261213152114_new_game_logos.sql',
      '20261214154816_fork_offers.sql',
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
      '20261221234341_job_backend.sql',
    ]);

    // The family holding the most games gives the instance its settings.
    expect(sqlite.prepare('SELECT * FROM budget_settings').all()).toEqual([
      {
        id: 'instance',
        reset_zone: 'America/Los_Angeles',
        unit_label: 'energy',
        micro_usd_per_unit: 100000,
        platform_cap_micro_usd: null,
        slots_new_game: 1,
        slots_edit: 3,
        hard_cap_multiplier: 1,
      },
    ]);
    // A creator in two families keeps the larger allowance, never a smaller one an admin did not set.
    expect(sqlite.prepare('SELECT user_id, daily_micro_usd FROM allowances ORDER BY user_id').all()).toEqual([
      { user_id: 'u1', daily_micro_usd: 900000 },
      { user_id: 'u2', daily_micro_usd: 300000 },
    ]);
    expect(sqlite.prepare('SELECT id, user_id, amount_micro_usd FROM budget_ledger ORDER BY id').all()).toEqual([
      { id: 'l1', user_id: 'u1', amount_micro_usd: 700 },
      { id: 'l2', user_id: 'u1', amount_micro_usd: 300 },
    ]);
    expect(sqlite.prepare('SELECT draft_id, user_id, cap_micro_usd FROM draft_budget').all()).toEqual([
      { draft_id: 'd1', user_id: 'u2', cap_micro_usd: 400 },
    ]);
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'family_budget_settings'").all()).toEqual([]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});

// A table rebuild drops the old table; with foreign keys on, that DROP cascades into every child (core#2272 found it
// would have deleted every release, build and access row when `games` is rebuilt).
it('rebuilds a parent table without cascading into its children', () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, '20260101000001_tables.sql'),
    `CREATE TABLE parent (id text PRIMARY KEY, extra text);
     CREATE TABLE child (id text PRIMARY KEY, parent_id text NOT NULL REFERENCES parent(id) ON DELETE CASCADE);
     INSERT INTO parent VALUES ('p', 'x');
     INSERT INTO child VALUES ('c', 'p');`,
  );
  writeFileSync(
    join(dir, '20260101000002_rebuild.sql'),
    `CREATE TABLE __new_parent (id text PRIMARY KEY);
     INSERT INTO __new_parent SELECT id FROM parent;
     DROP TABLE parent;
     ALTER TABLE __new_parent RENAME TO parent;`,
  );
  const { sqlite } = openDb(':memory:');
  try {
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    migrate({ sqlite, dir });
    expect(sqlite.prepare('SELECT id, parent_id FROM child').all()).toEqual([{ id: 'c', parent_id: 'p' }]);
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  } finally {
    sqlite.close();
  }
});

it('rejects a migration that leaves a new broken foreign key, and keeps keys on', () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, '20260101000001_tables.sql'),
    `CREATE TABLE parent (id text PRIMARY KEY);
     CREATE TABLE child (id text PRIMARY KEY, parent_id text NOT NULL REFERENCES parent(id));
     INSERT INTO parent VALUES ('p');
     INSERT INTO child VALUES ('c', 'p');`,
  );
  writeFileSync(join(dir, '20260101000002_orphan.sql'), `DELETE FROM parent;`);
  const { sqlite } = openDb(':memory:');
  try {
    expect(() => migrate({ sqlite, dir })).toThrow(/20260101000002_orphan.sql failed: foreign key check failed/);
    expect(sqlite.prepare('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 1 });
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  } finally {
    sqlite.close();
  }
});

// Prod holds ledger rows whose jobs were deleted long ago; they must not block every later migration.
it('tolerates foreign keys that were already broken before a migration', () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, '20260101000001_tables.sql'),
    `CREATE TABLE parent (id text PRIMARY KEY);
     CREATE TABLE child (id text PRIMARY KEY, parent_id text NOT NULL REFERENCES parent(id));`,
  );
  writeFileSync(join(dir, '20260101000002_more.sql'), `CREATE TABLE other (id text PRIMARY KEY);`);
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.pragma('foreign_keys = OFF');
    sqlite.exec(`INSERT INTO child VALUES ('orphan', 'gone')`);
    sqlite.pragma('foreign_keys = ON');
    writeFileSync(join(dir, '20260101000003_later.sql'), `CREATE TABLE later (id text PRIMARY KEY);`);
    expect(migrate({ sqlite, dir }).applied).toEqual(['20260101000003_later.sql']);
  } finally {
    sqlite.close();
  }
});
