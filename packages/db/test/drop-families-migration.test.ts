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

const KEPT = ['games', 'invitations', 'game_grants', 'game_access', 'allowances', 'jobs', 'budget_ledger'];

// The last step of core#2272: the family tables go, and nobody loses a game, a grant, access, an allowance or spend.
it('drops families and family_members and keeps every game, grant, access row, allowance and ledger total', () => {
  const migration = '20261210041448_drop_families.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-drop-families-'));
  dirs.push(dir);
  for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES ('f1', 'Weaver', 'u1', 't'), ('f2', 'QA', 'u2', 't');
      INSERT INTO family_members (family_id, user_id, role, capability, joined_at) VALUES
        ('f1', 'u1', 'owner', 'creator', 't'), ('f1', 'u3', 'member', 'player', 't'), ('f2', 'u2', 'owner', 'creator', 't');
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('g1', 'u1', 'One', 'listed', 'private', 't'), ('g2', 'u2', 'Two', 'private', 'private', 't');
      INSERT INTO invitations (id, kind, email, token_hash, game_id, inviter_id, expires_at, created_at, accepted_at, accepted_by)
        VALUES ('i1', 'play', 'p@example.com', '${'a'.repeat(64)}', 'g2', 'u2', 'x', 't', 't', 'u3');
      INSERT INTO game_grants (game_id, user_id, source_invite_id) VALUES ('g2', 'u3', 'i1');
      INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES ('g1', 'p@example.com', 'edit', 'u1', 't');
      INSERT INTO allowances (user_id, daily_micro_usd) VALUES ('u1', 500000), ('u3', 300000);
      INSERT INTO jobs
        (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
         hard_cap_micro_usd, usage_micro_usd, created_at, updated_at, released_at) VALUES
        ('j1', 'g1', 'main', 'u1', 'feature', 3, 'done', 'now', 'edit', '{}', '{}', 9000000, 0, 't', 't', 't');
      INSERT INTO budget_ledger (id, user_id, job_id, kind, amount_micro_usd, at, day_key) VALUES
        ('l1', 'u1', 'j1', 'reservation', 700, 't', '2026-12-09'), ('l2', 'u1', 'j1', 'usage', 300, 't', '2026-12-09');
    `);
    const rows = () =>
      Object.fromEntries(
        KEPT.map((table) => [
          table,
          sqlite.prepare<[], Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY rowid`).all(),
          sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() as Record<string, unknown>[],
        ]),
      );
    const before = rows();

    expect(migrate({ sqlite }).applied).toEqual([
      migration,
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

    expect(rows()).toEqual({
      ...before,
      invitations: before.invitations!.map((row) => ({ ...row, room_code: null })),
      games: before.games!.map((row) => ({ ...row, new_game_logo: null, test: 0 })),
      jobs: before.jobs!.map((row) => ({ ...row, backend: null })),
    });
    expect(sqlite.prepare('SELECT sum(amount_micro_usd) FROM budget_ledger').pluck().get()).toBe(1000);
    expect(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE name IN ('families', 'family_members') OR name LIKE 'famil%'")
        .all(),
    ).toEqual([]);
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(sqlite.prepare('PRAGMA integrity_check').pluck().get()).toBe('ok');
  } finally {
    sqlite.close();
  }
});
