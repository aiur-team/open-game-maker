import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

it('preserves old snapshot saves without inventing design provenance during migration', () => {
  const migration = '20261213020817_snapshot_playable_build.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-snapshot-migration-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file < migration)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('g1', 'u1', 'One', 'listed', 'private', 't');
      INSERT INTO play_snapshots (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at)
        VALUES ('snap_1', 'g1', 'build_1', 2, '{"room":4}', 'Boss door', 'u1', 't');
    `);
    copyFileSync(join(MIGRATIONS_DIR, migration), join(dir, migration));
    expect(migrate({ sqlite, dir }).applied).toEqual([migration]);
    expect(
      sqlite.prepare('SELECT payload, playable_design, playable_release_id, playable_public FROM play_snapshots').get(),
    ).toEqual({ payload: '{"room":4}', playable_design: null, playable_release_id: null, playable_public: 0 });
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
