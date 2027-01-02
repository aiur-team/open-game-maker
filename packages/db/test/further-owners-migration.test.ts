import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { migrationsFrom } from './migration-fixtures.js';

it('adds a table of further owners that goes with its game or account, and changes nothing else', () => {
  const migration = '20270102172500_further_owners.sql';
  const dir = mkdtempSync(join(tmpdir(), 'ogm-further-owners-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < migration))
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  const { sqlite } = openDb(':memory:');
  const tables = () =>
    sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE '%game_owners%' ORDER BY name").all();
  try {
    migrate({ sqlite, dir });
    const game = `INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES`;
    sqlite.exec(`${game} ('one', 'main', 'One', 'listed', 'public', 't')`);
    const before = tables();
    expect(migrate({ sqlite }).applied).toEqual(migrationsFrom(migration));
    expect(tables()).toEqual(before);
    // What an app from before still writes.
    sqlite.exec(`${game} ('two', 'main', 'Two', 'listed', 'public', 't')`);
    for (const id of ['a', 'b'])
      sqlite.exec(`INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
        VALUES ('${id}', '${id}', '${id}@example.test', 1, 0, 0)`);
    const add = (gameId: string, userId: string) =>
      sqlite.prepare("INSERT INTO game_owners VALUES (?, ?, 'main', 't')").run(gameId, userId);
    for (const [gameId, userId] of ['one a', 'one b', 'two a', 'two b'].map((pair) => pair.split(' ')))
      add(gameId!, userId!);
    expect(() => add('one', 'a')).toThrow(/UNIQUE/u);
    sqlite.exec("DELETE FROM games WHERE id = 'one'; DELETE FROM user WHERE id = 'a'");
    expect(sqlite.prepare('SELECT game_id, user_id FROM game_owners').all()).toEqual([
      { game_id: 'two', user_id: 'b' },
    ]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
