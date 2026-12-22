import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it('preserves historical aggregate play counts when upgrading', () => {
  const migration = '20261118033354_game_play_sessions.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-play-count-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO families (id, name, owner_user_id, created_at) VALUES ('f', 'Family', 'u', '2026-01-01');
      INSERT INTO games (id, family_id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('g', 'f', 'u', 'Game', 'private', 'private', '2026-01-01');
      INSERT INTO creator_analytics_daily (game_id, day, release_id, metric, scope, value) VALUES
        ('g', '2026-11-01', '', 'plays', '', 3),
        ('g', '2026-11-02', '', 'plays', '', 4),
        ('g', '2026-11-02', 'release', 'plays', '', 4),
        ('g', '2026-11-02', '', 'players', '', 2);
    `);
    expect(migrate({ sqlite }).applied).toEqual([
      migration,
      '20261120131223_prototype_review_content.sql',
      '20261120140217_prototype_review_sweep_state.sql',
      '20261120220454_game_drafts.sql',
      '20261123020745_energy_admin.sql',
      '20261123185739_scene_store.sql',
      '20261124030313_client_telemetry.sql',
      '20261127002110_fixed_roughhouse.sql',
      '20261127152311_coming_soon.sql',
      '20261128050146_publish_checks.sql',
      '20261128094519_game_access.sql',
      '20261129083105_ticket_lifecycle.sql',
      '20261129091600_game_demo.sql',
      '20261129110626_review_rereview.sql',
      '20261129193832_game_health_events.sql',
      '20261130071318_damp_wildside.sql',
      '20261201112231_report_delivery.sql',
      '20261201190859_remove_ai_asset_preference.sql',
      '20261202054415_report_approval.sql',
      '20261202054416_draft_budget.sql',
      '20261202224900_job_failure_reasons.sql',
      '20261202234455_display_names.sql',
      '20261203182410_illegal_unicorn.sql',
      '20261203194051_complete_moira_mactaggert.sql',
      '20261203205811_parallel_the_phantom.sql',
      '20261204123143_report_captures.sql',
      '20261209221921_energy_reminders.sql',
      '20261210013602_budget_settings.sql',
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
      '20261222065720_published_designs.sql',
    ]);
    expect(sqlite.prepare('SELECT game_id, plays FROM game_play_totals').all()).toEqual([{ game_id: 'g', plays: 7 }]);
    expect(migrate({ sqlite }).applied).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
