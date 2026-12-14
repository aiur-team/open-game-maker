import { describe, expect, it } from 'vitest';

import { migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { games, invitations } from '../src/schema/index.js';

function migratedDb() {
  const opened = openDb(':memory:');
  migrate({ sqlite: opened.sqlite });
  return opened;
}

describe('accounts schema', () => {
  it('stores a game and its invitation', () => {
    const { db, sqlite } = migratedDb();
    db.insert(games)
      .values({
        id: 'g-1',
        ownerId: 'u-1',
        title: 'Castle Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T00:00:00.000Z',
      })
      .run();
    db.insert(invitations)
      .values({
        id: 'i-1',
        kind: 'play',
        email: 'sam@example.com',
        tokenHash: 'a'.repeat(64),
        gameId: 'g-1',
        inviterId: 'u-1',
        expiresAt: '2026-11-04T00:00:00.000Z',
        createdAt: '2026-11-01T00:00:00.000Z',
      })
      .run();

    expect(db.select().from(invitations).get()).toMatchObject({ kind: 'play', gameId: 'g-1' });
    expect(db.select().from(games).get()).toMatchObject({ releaseState: 'released' });
    sqlite.prepare("UPDATE games SET release_state = 'coming_soon' WHERE id = ?").run('g-1');
    expect(db.select().from(games).get()).toMatchObject({ releaseState: 'coming_soon' });
    sqlite.close();
  });

  it('rejects duplicate invitation token hashes', () => {
    const { db, sqlite } = migratedDb();
    db.insert(games)
      .values({
        id: 'g-1',
        ownerId: 'u-1',
        title: 'Castle Game',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-11-01T00:00:00.000Z',
      })
      .run();
    const invitation = {
      kind: 'play' as const,
      email: 'sam@example.com',
      tokenHash: 'b'.repeat(64),
      gameId: 'g-1',
      inviterId: 'u-1',
      expiresAt: '2026-11-04T00:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    db.insert(invitations)
      .values({ id: 'i-1', ...invitation })
      .run();
    expect(() =>
      db
        .insert(invitations)
        .values({ id: 'i-2', ...invitation })
        .run(),
    ).toThrow(/UNIQUE/);
    sqlite.close();
  });

  // Accounts are player, maker or admin; there is no family (core#2272).
  it('rejects an account type other than player, maker or admin, and has no family tables', () => {
    const { sqlite } = migratedDb();
    expect(() =>
      sqlite
        .prepare('INSERT INTO allowed_users (email, role, added_by, added_at) VALUES (?, ?, ?, ?)')
        .run('sam@example.com', 'member', 'test', '2026-11-01T00:00:00.000Z'),
    ).toThrow(/CHECK/);
    expect(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('families', 'family_members')")
        .all(),
    ).toEqual([]);
    sqlite.close();
  });

  it('rejects invitation rows whose target fields do not match the kind', () => {
    const { sqlite } = migratedDb();
    sqlite
      .prepare(
        'INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('g-1', 'u-1', 'Game', 'private', 'private', '2026-11-01T00:00:00.000Z');
    expect(() =>
      sqlite
        .prepare(
          'INSERT INTO invitations (id, kind, email, token_hash, game_id, inviter_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          'i-room',
          'room',
          'sam@example.com',
          'c'.repeat(64),
          'g-1',
          'u-1',
          '2026-11-04T00:00:00.000Z',
          '2026-11-01T00:00:00.000Z',
        ),
    ).toThrow(/CHECK/);
    // Member invitations went with families (core#2272).
    expect(() =>
      sqlite
        .prepare(
          'INSERT INTO invitations (id, kind, email, token_hash, game_id, inviter_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run('i-member', 'member', 'sam@example.com', 'd'.repeat(64), 'g-1', 'u-1', '2026-11-04', '2026-11-01'),
    ).toThrow(/CHECK/);
    sqlite.close();
  });
});
