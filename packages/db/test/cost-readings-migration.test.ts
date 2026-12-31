import { copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations, migrationsFrom } from './migration-fixtures.js';

it('adds the cost readings and keeps every existing row', () => {
  const migration = expectedMigrations.find((name) => name.endsWith('_cost_readings.sql'))!;
  const dir = testTempDir('ogm-cost-readings-');
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration))
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO energy_caps (id, "limit", updated_at) VALUES ('claude/plan', 12.5, 't'), ('netlify/credits', NULL, 't');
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
    expect(sqlite.prepare('SELECT count(*) FROM cost_readings').pluck().get()).toBe(0);
    // A figure without its time and period cannot be stored: it could only be shown as something it is not.
    expect(() =>
      sqlite.exec("INSERT INTO cost_readings (provider, spent_micro_usd, next_try_at) VALUES ('railway', 1, 't')"),
    ).toThrow(/cost_readings_figure/u);
  } finally {
    sqlite.close();
  }
});
