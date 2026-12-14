import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { setCreatorNames } from '../src/operator/creator-names.js';
import { makeDeps } from './helpers.js';

it('validates every target before writing and sets the requested names atomically', () => {
  const { db, sqlite } = makeDeps();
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
    .values([
      {
        id: 'restore',
        ownerId: 'owner',
        title: 'RestoreBound',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'loki',
        ownerId: 'owner',
        title: 'House of Loki',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: new Date().toISOString(),
      },
    ])
    .run();
  expect(() => setCreatorNames(db, 'owner', 'loki', 'restore')).toThrow();
  expect(db.select().from(schema.user).get()?.name).toBe('Kevin');
  sqlite.exec(
    "CREATE TRIGGER fail_loki BEFORE UPDATE ON games WHEN NEW.id = 'loki' BEGIN SELECT RAISE(ABORT, 'test failure'); END",
  );
  expect(() => setCreatorNames(db, 'owner', 'restore', 'loki')).toThrow();
  expect(db.select().from(schema.user).get()?.name).toBe('Kevin');
  expect(db.select().from(schema.games).where(eq(schema.games.id, 'restore')).get()?.creatorName).toBeNull();
  sqlite.exec('DROP TRIGGER fail_loki');
  setCreatorNames(db, 'owner', 'restore', 'loki');
  expect(db.select().from(schema.user).get()?.name).toBe('Uncle Kevin');
  expect(db.select().from(schema.games).where(eq(schema.games.id, 'restore')).get()?.creatorName).toBe('Finn');
  expect(db.select().from(schema.games).where(eq(schema.games.id, 'loki')).get()?.creatorName).toBe('Uncle Adam');
});
