import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { appMeta } from '../src/schema/index.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-migrate-shipped-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('shipped migrations', () => {
  it('applies the shipped migrations once and records them', () => {
    const { sqlite, db } = openDb(join(tempDir(), 'ogm.sqlite3'));
    const migrations = [
      '20261101000000_app_meta.sql',
      '20261101114708_game_daemons.sql',
      '20261101122027_accounts.sql',
      '20261101133303_aiur_events.sql',
      '20261101135125_notify.sql',
      '20261101145358_analytics.sql',
      '20261101153851_auth.sql',
      '20261101170027_design_log.sql',
      '20261101172625_jobs_budget.sql',
      '20261101183204_build_chat.sql',
      '20261101194843_reports.sql',
      '20261101204433_rooms.sql',
      '20261101233648_job_tickets.sql',
      '20261102012011_reapply_reports.sql',
      '20261102021630_achievements.sql',
      '20261102021647_creator_analytics.sql',
      '20261102023444_nullable_branch_fork_sha.sql',
      '20261102023822_saves.sql',
      '20261102033839_scope_sessions.sql',
      '20261102050906_usage_samples.sql',
      '20261102054226_merge_plans.sql',
      '20261102092046_scope_session_revisions.sql',
      '20261102100555_report_triage.sql',
      '20261102110848_releases.sql',
      '20261102160540_game_abuse_flags.sql',
      '20261102161607_chat_attachments.sql',
      '20261103023559_games_forked_from.sql',
      '20261105220609_game_slugs.sql',
      '20261106011027_allow_list.sql',
      '20261106181658_daemons_by_game_slug.sql',
      '20261106213727_game_github_path.sql',
      '20261107003901_design_decisions.sql',
      '20261107225942_command_reviews.sql',
      '20261108035442_game_reviews.sql',
      '20261108055645_energy.sql',
      '20261108155353_review_drafts.sql',
      '20261109125710_command_rename.sql',
      '20261110053451_allow_ai_generated_assets.sql',
      '20261114130207_review_rounds.sql',
      '20261115014643_game_plays.sql',
      '20261116045852_review_answer_guards.sql',
      '20261116135518_review_effort.sql',
      '20261118033354_game_play_sessions.sql',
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
    ];
    expect(migrate({ sqlite })).toEqual({ applied: migrations });
    expect(migrate({ sqlite })).toEqual({ applied: [] });
    expect(
      db
        .select()
        .from(appMeta)
        .all()
        .map(({ key }) => key),
    ).toEqual(migrations.map((file) => `migration:${file}`));
    sqlite.close();
  });
});
