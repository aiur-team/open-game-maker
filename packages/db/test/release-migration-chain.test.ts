import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

const forkMigration = '20261214154816_fork_offers.sql';
const releaseMigrations = ['20261214155427_release_changelog.sql', '20261214162247_release_changelog_backfills.sql'];

it('chains the changelog snapshots after fork offers without reverting its schema', () => {
  const snapshot = (stamp: string) =>
    JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'meta', `${stamp}_snapshot.json`), 'utf8')) as {
      id: string;
      prevId: string;
      tables: Record<string, unknown>;
      _meta: unknown;
    };
  const fork = snapshot('20261214154816');
  const changelog = snapshot('20261214155427');
  const backfills = snapshot('20261214162247');

  expect(changelog.prevId).toBe(fork.id);
  expect(backfills.prevId).toBe(changelog.id);
  for (const next of [changelog, backfills]) {
    expect(next.tables.fork_offers).toEqual(fork.tables.fork_offers);
    expect(next.tables).not.toHaveProperty('variant_offers');
    expect(next._meta).toEqual(fork._meta);
  }
});

it('upgrades a database already on fork offers and preserves its offers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-release-chain-'));
  const { sqlite } = openDb(':memory:');
  try {
    for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name <= forkMigration)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
    }
    migrate({ sqlite, dir });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('original', 'u1', 'Original', 'listed', 'public', 't'),
        ('copy', 'u2', 'Copy', 'private', 'private', 't');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
        VALUES ('copy-main', 'copy', 'main', 'refs/heads/main', 3, 'active', 'u2', 't');
      INSERT INTO fork_offers
        (id, source_game_id, source_branch_id, from_rev, to_rev, target_game_id, title, offered_by, status, created_at)
        VALUES ('offer', 'copy', 'copy-main', 1, 3, 'original', 'Gravity', 'u2', 'offered', 't');
    `);
    const offers = sqlite.prepare('SELECT * FROM fork_offers').all();
    expect(migrate({ sqlite }).applied).toEqual(releaseMigrations);
    expect(sqlite.prepare('SELECT * FROM fork_offers').all()).toEqual(offers);
    expect(
      sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'release_changelog_backfills'").get(),
    ).toBeTruthy();
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(migrate({ sqlite }).applied).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
