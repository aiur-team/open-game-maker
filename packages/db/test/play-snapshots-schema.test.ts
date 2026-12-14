import { describe, expect, it } from 'vitest';

import { migrate, openDb } from '../src/index.js';

describe('play snapshots schema', () => {
  it('keeps named snapshots in their own table, apart from player save slots, and drops them with their game', () => {
    const { sqlite } = openDb(':memory:');
    expect(migrate({ sqlite }).applied).toContain('20261211004418_play_snapshots.sql');
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
        VALUES ('g1', 'u1', 'One', 'listed', 'private', 't');
      INSERT INTO play_snapshots (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at)
        VALUES ('snap_1', 'g1', 'build_1', 2, '{"room":4}', 'Boss door', 'u1', 't');
    `);
    expect(
      sqlite.prepare('SELECT playable_design, playable_release_id, playable_public FROM play_snapshots').get(),
    ).toEqual({
      playable_design: null,
      playable_release_id: null,
      playable_public: 0,
    });
    expect(sqlite.prepare('SELECT count(*) AS n FROM save_slots').get()).toEqual({ n: 0 });
    expect(() =>
      sqlite.exec(`INSERT INTO play_snapshots (id, game_id, build_id, save_schema_version, payload, name, author_id, created_at)
        VALUES ('snap_2', 'g1', 'build_1', 2, '{}', '', 'u1', 't')`),
    ).toThrow(/play_snapshots_name_check/);
    sqlite.pragma('foreign_keys = ON');
    sqlite.exec(`DELETE FROM games WHERE id = 'g1'`);
    expect(sqlite.prepare('SELECT count(*) AS n FROM play_snapshots').get()).toEqual({ n: 0 });
  });
});
