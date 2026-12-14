import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { gameCreatorName } from '../src/games/games.js';
import { makeDeps } from './helpers.js';

it('uses the current owner name unless a game has an override', () => {
  const { db } = makeDeps();
  db.insert(schema.user)
    .values({
      id: 'owner',
      name: 'Kevin',
      email: 'owner@example.test',
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .run();
  db.insert(schema.games)
    .values({
      id: 'game',
      ownerId: 'owner',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: new Date().toISOString(),
    })
    .run();
  const game = () => db.select().from(schema.games).where(eq(schema.games.id, 'game')).get()!;
  expect(gameCreatorName(db, game())).toBe('Kevin');
  db.update(schema.user).set({ name: 'Uncle Kevin' }).where(eq(schema.user.id, 'owner')).run();
  expect(gameCreatorName(db, game())).toBe('Uncle Kevin');
  db.update(schema.games).set({ creatorName: 'Finn' }).where(eq(schema.games.id, 'game')).run();
  expect(gameCreatorName(db, game())).toBe('Finn');
});
