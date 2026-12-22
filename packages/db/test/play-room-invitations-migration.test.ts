import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// Member invitations go with families (core#2272); every play and room invitation, and the play grants that point at
// them, must survive the table rebuild.
it('drops member invitations and keeps play and room invitations with their grants', () => {
  const migration = '20261210014724_play_room_invitations.sql';
  dir = mkdtempSync(join(tmpdir(), 'ogm-invitations-migration-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES ('f', 'Weaver', 'u1', '2026-01-01');
      INSERT INTO games (id, family_id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('g1', 'f', 'u1', 'One', 'private', 'private', '2026-01-01');
      INSERT INTO invitations
        (id, family_id, kind, email, token_hash, capability, game_id, room_id, inviter_id, expires_at, accepted_at,
         accepted_by, created_at) VALUES
        ('i-member', 'f', 'member', 'm@example.com', 'h1', 'player', NULL, NULL, 'u1', '2099-01-01', NULL, NULL, 't'),
        ('i-play', 'f', 'play', 'p@example.com', 'h2', NULL, 'g1', NULL, 'u1', '2099-01-01', 't', 'u2', 't'),
        ('i-room', 'f', 'room', 'r@example.com', 'h3', NULL, 'g1', 'room-1', 'u1', '2099-01-01', NULL, NULL, 't');
      INSERT INTO game_grants (game_id, user_id, source_invite_id) VALUES ('g1', 'u2', 'i-play');
    `);
    expect(migrate({ sqlite }).applied).toEqual([
      migration,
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
      '20261222065720_published_designs.sql',
    ]);

    expect(sqlite.prepare('SELECT id, kind, game_id, room_id, accepted_by FROM invitations ORDER BY id').all()).toEqual(
      [
        { id: 'i-play', kind: 'play', game_id: 'g1', room_id: null, accepted_by: 'u2' },
        { id: 'i-room', kind: 'room', game_id: 'g1', room_id: 'room-1', accepted_by: null },
      ],
    );
    expect(sqlite.prepare('SELECT game_id, user_id, source_invite_id FROM game_grants').all()).toEqual([
      { game_id: 'g1', user_id: 'u2', source_invite_id: 'i-play' },
    ]);
    const columns = (sqlite.prepare('PRAGMA table_info(invitations)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).not.toContain('family_id');
    expect(columns).not.toContain('capability');
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});
