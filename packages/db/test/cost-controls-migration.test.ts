import { copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations, migrationsFrom } from './migration-fixtures.js';

it('adds the cost limits and stops and keeps every existing row', () => {
  const migration = expectedMigrations.find((name) => name.endsWith('_cost_controls.sql'))!;
  const dir = testTempDir('ogm-cost-controls-');
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration))
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO cost_readings (provider, basis, spent_micro_usd, period_start, period_end, read_at, next_try_at)
        VALUES ('railway', 'reported', 2500000, 'a', 'b', 'c', 'd');
      INSERT INTO energy_caps (id, "limit", updated_at) VALUES ('claude/plan', 12.5, 't');
      INSERT INTO app_meta (key, value) VALUES ('sample', 'kept');
    `);
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    // The migrator records what it applied in app_meta, so that table is checked by its own row.
    const known = tables.filter((name) => name !== 'app_meta');
    const rows = () => known.map((name) => sqlite.prepare(`SELECT * FROM "${name}"`).all());
    const before = rows();
    expect(migrate({ sqlite }).applied).toEqual(migrationsFrom(migration));
    expect(rows()).toEqual(before);
    expect(sqlite.prepare("SELECT value FROM app_meta WHERE key = 'sample'").pluck().get()).toBe('kept');
    // Nothing is limited or stopped until an admin does it.
    for (const table of ['cost_controls', 'cost_events', 'cost_paused_jobs'])
      expect(sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
    // A stop always says who did it, and a limit of nothing cannot be stored.
    expect(() => sqlite.exec("INSERT INTO cost_controls (provider, stopped_at) VALUES ('railway', 't')")).toThrow(
      /cost_controls_stop/u,
    );
    expect(() => sqlite.exec("INSERT INTO cost_controls (provider, limit_micro_usd) VALUES ('railway', 0)")).toThrow(
      /cost_controls_limit/u,
    );
  } finally {
    sqlite.close();
  }
});
