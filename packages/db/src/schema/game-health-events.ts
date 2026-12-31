import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Durable requests to open a game as its players do: it became available to them, or its new version was refused. */
export const gameHealthEvents = sqliteTable('game_health_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  gameId: text('game_id').notNull(),
  gameSlug: text('game_slug'),
  createdAt: text('created_at').notNull(),
});

/** Release notifications survive deletion of the release or its game. */
export const gameHealthReleaseEvents = sqliteTable('game_health_release_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  gameId: text('game_id').notNull(),
  gameSlug: text('game_slug'),
  releaseId: text('release_id').notNull(),
  buildId: text('build_id').notNull(),
  createdAt: text('created_at').notNull(),
});

/** Checkpoints travel with the database when it is backed up or restored. */
export const gameHealthCursors = sqliteTable('game_health_cursors', {
  name: text('name').primaryKey(),
  value: integer('value').notNull(),
});
