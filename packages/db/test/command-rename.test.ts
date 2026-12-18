import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations } from './migration-fixtures.js';

const RENAME = '20261109125710_command_rename.sql';
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function columns(sqlite: ReturnType<typeof openDb>['sqlite'], table: string): string[] {
  return sqlite
    .prepare<[], { name: string }>(`PRAGMA table_info(${table})`)
    .all()
    .map(({ name }) => name);
}

// "Checkpoint" became aiur's "Command" (#571). Commands already stored under the old names must survive the rename:
// a creator's open question would otherwise vanish from the build chat and the inbox after the upgrade.
describe('command rename migration', () => {
  it('keeps stored checkpoints as Commands', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ogm-command-rename-'));
    dirs.push(dir);
    for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < RENAME)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    const { sqlite } = openDb(':memory:');
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO checkpoints (decision_id, job_id, daemon_slug, version, question, options, status, opened_at)
      VALUES ('d_1', 'j_1', 'game-1', 2, 'Which look?', '[]', 'open', '2026-11-08T10:00:00.000Z');
      INSERT INTO build_chat_messages (id, job_id, at, actor, kind, checkpoint_json)
      VALUES ('m_1', 'j_1', '2026-11-08T10:00:00.000Z', 'agent', 'checkpoint',
        '{"checkpoint_id":"cp_1","decision_id":"d_1","question":"Which look?","options":[],"status":"open"}');
      INSERT INTO build_chat_messages (id, job_id, at, actor, kind, text)
      VALUES ('m_2', 'j_1', '2026-11-08T10:01:00.000Z', 'agent', 'text', 'hello');
    `);

    expect(migrate({ sqlite }).applied).toEqual(expectedMigrations.slice(expectedMigrations.indexOf(RENAME)));
    expect(migrate({ sqlite }).applied).toEqual([
      RENAME,
      AI_SETTING,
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
      '20261215000001_release_changelog.sql',
      '20261215000002_release_changelog_backfills.sql',
      '20261215205305_game_imports.sql',
      '20261215205306_game_conversation.sql',
      '20261216133619_fork_offer_source.sql',
      '20261218045650_report_archive.sql',
      '20261218065036_agent_defaults.sql',
      '20261218195219_game_conversation_turn_answer.sql',
      '20261219023208_work_events.sql',
    ]);

    expect(sqlite.prepare('SELECT decision_id, version, status FROM commands').all()).toEqual([
      { decision_id: 'd_1', version: 2, status: 'open' },
    ]);
    const rows = sqlite
      .prepare<[], { id: string; kind: string; command_json: string | null; text: string | null }>(
        'SELECT id, kind, command_json, text FROM build_chat_messages ORDER BY seq',
      )
      .all();
    expect(rows.map(({ id, kind, text }) => ({ id, kind, text }))).toEqual([
      { id: 'm_1', kind: 'command', text: null },
      { id: 'm_2', kind: 'text', text: 'hello' },
    ]);
    expect(JSON.parse(rows[0]!.command_json!)).toEqual({
      command_id: 'cp_1',
      decision_id: 'd_1',
      question: 'Which look?',
      options: [],
      status: 'open',
    });
    expect(columns(sqlite, 'design_decisions')).toContain('command_id');
    expect(columns(sqlite, 'command_reviews')).toContain('command_id');
    sqlite.close();
  });
});
