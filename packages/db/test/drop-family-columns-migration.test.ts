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

const TABLES = ['games', 'jobs', 'game_drafts', 'game_abuse_flags', 'activity_events'];

// No families (core#2272): the family_id columns go, and every game, job, draft, flag and activity row stays as it was.
it('drops family_id from games, jobs, drafts, abuse flags and activity events without losing a row', () => {
  const migration = '20261210024138_drop_family_columns.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-drop-family-'));
  dirs.push(dir);
  for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES ('f1', 'Weaver', 'u1', 't');
      INSERT INTO family_members (family_id, user_id, role, capability, joined_at) VALUES ('f1', 'u1', 'owner', 'creator', 't');
      INSERT INTO games (id, family_id, owner_id, title, slug, visibility, repo_visibility, created_at, delisted_at) VALUES
        ('g1', 'f1', 'u1', 'One', 'one', 'listed', 'private', 't', NULL),
        ('g2', 'f1', 'u1', 'Two', NULL, 'private', 'public', 't', 'd');
      INSERT INTO jobs
        (id, game_id, branch_id, family_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
         hard_cap_micro_usd, usage_micro_usd, idempotency_key, created_at, updated_at) VALUES
        ('j1', 'g1', 'main', 'f1', 'u1', 'feature', 3, 'done', 'now', 'edit', '{"title":"x"}', '{}', 9000000, 12, 'k1', 't', 't');
      INSERT INTO game_drafts (id, family_id, creator_id, choices, status, game_id, created_at, updated_at, expires_at) VALUES
        ('d1', 'f1', 'u1', '{}', 'open', 'g1', 't', 't', 'x');
      INSERT INTO game_abuse_flags (id, game_id, family_id, flagged_by, reason, created_at) VALUES
        ('a1', 'g2', 'f1', 'u1', 'spam', 't');
      INSERT INTO activity_events
        (id, ts, received_at, family_id, game_id, job_id, actor, activity, boundary, source, meta_json,
         principal_kind, principal_id) VALUES
        ('e1', 't', 't', 'f1', 'g1', 'j1', 'agent', 'playtesting', 'point', 'skill', '{}', 'job', 'j1');
      INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES ('g1', 'p@example.com', 'play', 'u1', 't');
    `);
    const triggers = () =>
      sqlite
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name <> 'games_test_flag' ORDER BY name",
        )
        .all();
    const triggersBefore = triggers();
    const rows = () =>
      Object.fromEntries(
        TABLES.map((table) => [
          table,
          (sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all() as Record<string, unknown>[]).map((row) => {
            const kept = { ...row };
            delete kept.family_id;
            return kept;
          }),
        ]),
      );
    const before = rows();

    expect(migrate({ sqlite }).applied).toEqual([
      migration,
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
    ]);

    for (const table of TABLES) {
      const columns = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(columns, table).not.toContain('family_id');
    }
    expect(rows()).toEqual({
      ...before,
      games: before.games!.map((row) => ({ ...row, new_game_logo: null, test: 0 })),
    });
    // Rebuilding games drops its triggers; fork provenance must stay immutable, and child rows must not cascade away.
    const triggersAfter = triggers() as { name: string; sql: string }[];
    expect(triggersAfter.filter(({ name }) => !name.startsWith('game_conversation_turn_'))).toEqual(triggersBefore);
    expect(
      triggersAfter.filter(({ name }) => name.startsWith('game_conversation_turn_')).map(({ name }) => name),
    ).toEqual(['game_conversation_turn_insert', 'game_conversation_turn_update']);
    expect(() => sqlite.prepare("UPDATE games SET forked_from_game_id = 'g2' WHERE id = 'g1'").run()).toThrow(
      /fork provenance/,
    );
    expect(sqlite.prepare('SELECT game_id, email FROM game_access').all()).toEqual([
      { game_id: 'g1', email: 'p@example.com' },
    ]);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(sqlite.prepare('PRAGMA integrity_check').pluck().get()).toBe('ok');
  } finally {
    sqlite.close();
  }
});
