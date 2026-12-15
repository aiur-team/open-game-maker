import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { appMeta } from '../src/schema/index.js';
import { expectedMigrations } from './migration-fixtures.js';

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
    const migrations = expectedMigrations;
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
