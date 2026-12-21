import { migrate, openDb, schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { parentIssueFor } from '../../src/intake/parent.js';

it('masks private asset preferences echoed in a model plan or creation label at publication', () => {
  const { sqlite, db } = openDb(':memory:');
  try {
    migrate({ sqlite });
    const at = '2026-12-21T12:00:00.000Z';
    const game = { id: 'g_1', title: 'Lantern Bay', slug: 'lantern-bay' };
    db.insert(schema.games)
      .values({ ...game, ownerId: 'u_1', visibility: 'private', repoVisibility: 'private', createdAt: at })
      .run();
    const choices = {
      genre: 'Platformer',
      vibe: 'Cozy',
      family: 'pixel',
      world: 'Forest',
      players: 'single',
      pov: 'side',
      other: 'Inspired by SECRET [Sprite]+',
      assetPreferences: [{ id: 'track:1.0', name: 'Secret [Sprite]+', note: 'Private\ncodename', review: 'avoid' }],
    };
    const title = 'Lantern Bay with Secret [Sprite]+';
    const summary = 'A platformer using track:1.0. Avoid SECRET [SPRITE]+ because of private codename.';
    db.insert(schema.gameDrafts)
      .values({
        id: 'd_1',
        creatorId: 'u_1',
        gameId: game.id,
        choices: JSON.stringify(choices),
        status: 'promoted',
        revision: 1,
        scope: JSON.stringify({ title, summary }),
        scopeHash: 'hash',
        createdAt: at,
        updatedAt: at,
        expiresAt: at,
      })
      .run();

    const parent = parentIssueFor(
      db,
      { id: 'j_1', gameId: game.id, kind: 'new_game', createdAt: at, plan: JSON.stringify({ title, summary }) },
      game,
    )!;

    expect(parent.title).toBe('Lantern Bay with [redacted]');
    expect(parent.body).toContain('Brief: A platformer using [redacted]. Avoid [redacted] because of [redacted].');
    expect(parent.body).toContain('- Other: Inspired by [redacted]');
    expect(parent.body).toContain('0 liked, 1 disliked, 1 with notes.');
    expect(parent.choices).toEqual(choices);
  } finally {
    sqlite.close();
  }
});
