import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations } from './migration-fixtures.js';

const added = expectedMigrations.find((file) => file.endsWith('_replaced_published_designs.sql'))!;

/* #4303 adds a table only: the code from before it (prod's promotion and design reads) runs unchanged on the new schema. */
it('keeps the code before the kept designs working on the migrated schema', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-kept-designs-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of expectedMigrations.slice(0, expectedMigrations.indexOf(added)))
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    migrate({ sqlite, dir });
    sqlite.pragma('foreign_keys = OFF');
    const live =
      "INSERT INTO published_designs (game_id, release_id, build_id, design_json) VALUES ('g', ?, ?, ?) ON CONFLICT (game_id) DO UPDATE SET release_id = excluded.release_id, build_id = excluded.build_id, design_json = excluded.design_json";
    sqlite.prepare(live).run('r1', 'b1', '{"v":1}');
    expect(migrate({ sqlite }).applied).toContain(added);
    // The old promotion's upsert and the old route's read, as they were written before the new table.
    sqlite.prepare(live).run('r2', 'b2', '{"v":2}');
    const read = 'SELECT design_json FROM published_designs WHERE game_id = ? AND release_id = ? AND build_id = ?';
    expect(sqlite.prepare(read).get('g', 'r2', 'b2')).toEqual({ design_json: '{"v":2}' });
    expect(sqlite.prepare(read).get('g', 'r1', 'b1')).toBeUndefined();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM replaced_published_designs').get()).toEqual({ n: 0 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM published_designs').get()).toEqual({ n: 1 });
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
