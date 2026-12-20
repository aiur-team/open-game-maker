import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it('preserves historical draft caps and keeps turn charges after draft deletion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-draft-charges-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter(
      (name) => name.endsWith('.sql') && name <= '20261220074408_game_conversation_uploads.sql',
    )) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO draft_budget (draft_id, user_id, cap_micro_usd, started_at, settled_at)
        VALUES ('legacy', 'u', 1500000, '2026-12-19T12:00:00Z', '2026-12-20T12:00:00Z');
    `);

    migrate({ sqlite });
    expect(sqlite.prepare('SELECT * FROM draft_budget WHERE draft_id = ?').get('legacy')).toMatchObject({
      user_id: 'u',
      cap_micro_usd: 1_500_000,
      started_at: '2026-12-19T12:00:00Z',
      settled_at: '2026-12-20T12:00:00Z',
      legacy_accounting: 1,
    });
    sqlite.exec(`
      INSERT INTO game_drafts (id, creator_id, choices, status, created_at, updated_at, expires_at)
        VALUES ('measured', 'u', '{}', 'open', '2026-12-20T12:00:00Z', '2026-12-20T12:00:00Z', '2026-12-21T12:00:00Z');
      INSERT INTO draft_budget (draft_id, user_id, cap_micro_usd, started_at, legacy_accounting)
        VALUES ('measured', 'u', 1500000, '2026-12-20T12:00:00Z', 0);
      INSERT INTO draft_turn_charges (id, draft_id, started_at, cost_micro_usd)
        VALUES ('turn', 'measured', '2026-12-20T12:00:00Z', 10000);
      DELETE FROM game_drafts WHERE id = 'measured';
    `);
    expect(sqlite.prepare('SELECT draft_id, cost_micro_usd FROM draft_turn_charges').all()).toEqual([
      { draft_id: 'measured', cost_micro_usd: 10_000 },
    ]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
