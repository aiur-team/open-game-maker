import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { creationLook } from '../../src/games/creation-look.js';
import { makeDeps } from '../helpers.js';

it('names the look picked in New Game, also once the game has a repository', () => {
  const { db } = makeDeps();
  const at = new Date().toISOString();
  db.insert(schema.games)
    .values({
      id: 'game',
      ownerId: 'owner',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  const game = () => db.select().from(schema.games).where(eq(schema.games.id, 'game')).get()!;
  expect(creationLook(db, game())).toEqual({});
  const draft = (id: string, family: string, updatedAt: string) =>
    db
      .insert(schema.gameDrafts)
      .values({
        id,
        creatorId: 'owner',
        choices: JSON.stringify({ family }),
        status: 'promoted',
        gameId: 'game',
        createdAt: at,
        updatedAt,
        expiresAt: at,
      })
      .run();
  draft('d_old', 'pixel-16', '2026-12-19T00:00:00.000Z');
  draft('d_new', 'kaykit-dungeon', '2026-12-20T00:00:00.000Z');
  expect(creationLook(db, game())).toEqual({ creationLook: 'kaykit-dungeon' });
  /* A game made without a logo has no art of its own when it is built either (#3834). */
  db.update(schema.games).set({ repoUrl: 'https://github.com/o/game' }).where(eq(schema.games.id, 'game')).run();
  expect(creationLook(db, game())).toEqual({ creationLook: 'kaykit-dungeon' });
  draft('d_any', 'any', '2026-12-21T00:00:00.000Z');
  expect(creationLook(db, game())).toEqual({});
});
