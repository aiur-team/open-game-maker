import { migrate, openDb, schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { parentIssueFor } from '../../src/intake/parent.js';

const at = '2026-12-21T12:00:00.000Z';
const game = { id: 'g_1', title: 'Lantern Bay', slug: 'lantern-bay' };
const baseChoices = {
  genre: 'Platformer',
  vibe: 'Cozy',
  family: 'pixel',
  world: 'Forest',
  players: 'single',
  pov: 'side',
};

function publish(choices: object, title: string, summary: string) {
  const { sqlite, db } = openDb(':memory:');
  try {
    migrate({ sqlite });
    db.insert(schema.games)
      .values({ ...game, ownerId: 'u_1', visibility: 'private', repoVisibility: 'private', createdAt: at })
      .run();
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
    return parentIssueFor(
      db,
      { id: 'j_1', gameId: game.id, kind: 'new_game', createdAt: at, plan: JSON.stringify({ title, summary }) },
      game,
    )!;
  } finally {
    sqlite.close();
  }
}

it('masks private asset preferences echoed in a model plan or creation label at publication', () => {
  const choices = {
    ...baseChoices,
    other: 'Inspired by SECRET [Sprite]+',
    assetPreferences: [{ id: 'track:1.0', name: 'Secret [Sprite]+', note: 'Private\ncodename', review: 'avoid' }],
  };
  const parent = publish(
    choices,
    'Lantern Bay with Secret [Sprite]+',
    'A platformer using track:1.0. Avoid SECRET [SPRITE]+ because of private codename.',
  );

  expect(parent.title).toBe('Lantern Bay with [redacted]');
  expect(parent.body).toContain('Brief: A platformer using [redacted]. Avoid [redacted] because of [redacted].');
  expect(parent.body).toContain('- Other: Inspired by [redacted]');
  expect(parent.body).toContain('0 liked, 1 disliked, 1 with notes.');
  expect(parent.choices).toEqual(choices);
});

it('masks a rated pack, and a private name in the plural or joined another way', () => {
  const rated = (categoryPath: string[], name: string) => ({
    id: `category:${categoryPath.join('/')}`,
    name,
    categoryPath,
    review: 'want',
  });
  const parent = publish(
    {
      ...baseChoices,
      assetPreferences: [
        rated(['visual', 'flat2d', 'studio-paper-theatre'], 'Paper Theatre'),
        rated(['audio', 'music', 'chiptune', 'studio-tape-loops'], 'Tape Loops 2'),
        { id: 't1:studio/golem@1', name: 'Crystal Golem', review: 'want' },
      ],
    },
    'Lantern Bay in Paper Theatre',
    'Like studio-paper-theatre with Tape Loops 2. Crystal Golems guard it, a crystal-golem leads, **Crystal** Golem ends.',
  );

  expect(parent.title).toBe('Lantern Bay in [redacted]');
  expect(parent.body).toContain(
    'Brief: Like [redacted] with [redacted]. [redacted] guard it, a [redacted] leads, **[redacted] ends.',
  );
});

it('leaves ordinary words alone when a rated asset, category or note happens to share them', () => {
  const summary = 'Build a cute knight quest for 2 players through the pixel ruins, never the old mill road.';
  const parent = publish(
    {
      ...baseChoices,
      assetPreferences: [
        { id: 'a1', name: 'Knight', review: 'want', note: 'cute' },
        { id: 'category:visual/pixel/ui', name: 'UI', categoryPath: ['visual', 'pixel', 'ui'], review: 'want' },
        { id: 'category:visual/pixel', name: 'Pixel ruins', categoryPath: ['visual', 'pixel'], note: 'mill road' },
        { id: 'a2', name: 'Ruin 2', review: 'avoid' },
        { id: 'a3', name: '2', review: 'want' },
      ],
    },
    'Knights of the Ruin 21',
    summary,
  );

  expect(parent.title).toBe('Knights of the Ruin 21');
  expect(parent.body).toContain(`Brief: ${summary.replace('mill road', '[redacted]')}`);
});
