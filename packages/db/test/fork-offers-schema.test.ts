import { describe, expect, it } from 'vitest';

import { migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';

// core#2340: an offer names a non-empty range of a copy's version and an original that is another game.
describe('fork offers schema', () => {
  it('keeps an offer to a real range of another game, and drops it with the copy', () => {
    const { sqlite } = openDb(':memory:');
    migrate({ sqlite });
    sqlite.exec(`
      INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at) VALUES
        ('g_original', 'u_1', 'Original', 'listed', 'public', 't'),
        ('g_copy', 'u_2', 'Copy', 'private', 'private', 't');
      INSERT INTO branches (id, game_id, name, git_ref, head_rev, status, created_by, created_at)
      VALUES ('b_copy', 'g_copy', 'main', 'refs/heads/main', 3, 'active', 'u_2', 't');
    `);
    const offer = sqlite.prepare(
      `INSERT INTO fork_offers
         (id, source_game_id, source_branch_id, from_rev, to_rev, target_game_id, title, offered_by, status, created_at)
       VALUES (?, 'g_copy', 'b_copy', ?, ?, ?, 'Gravity', 'u_2', 'offered', 't')`,
    );

    offer.run('o_1', 1, 3, 'g_original');
    /* One without a change of the design. */
    offer.run('o_5', 1, 0, 'g_original');
    expect(() => offer.run('o_2', 0, 3, 'g_original')).toThrow(/fork_offers_range_check/);
    expect(() => offer.run('o_3', 3, 1, 'g_original')).toThrow(/fork_offers_range_check/);
    expect(() => offer.run('o_4', 1, 3, 'g_copy')).toThrow(/fork_offers_distinct_games_check/);

    sqlite.exec(`DELETE FROM games WHERE id = 'g_copy'`);
    expect(sqlite.prepare('SELECT count(*) FROM fork_offers').pluck().get()).toBe(0);
    sqlite.close();
  });
});
