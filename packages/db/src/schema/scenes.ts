import { sql } from 'drizzle-orm';
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';

/**
 * The shared scene documents (#1207's head and revision log, #1209): the map maker saves the creator's edits here and
 * `gm scene pull`/`push` sync agents through it. `doc` and `revision` are canonical JSON (`SceneDoc`, `SceneRevision`).
 */
export const sceneHeads = sqliteTable(
  'scene_heads',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    scene: text('scene').notNull(),
    rev: integer('rev').notNull(),
    doc: text('doc').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.scene] }),
    check('scene_heads_rev_check', sql`${table.rev} >= 0`),
  ],
);

export const sceneRevisions = sqliteTable(
  'scene_revisions',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    scene: text('scene').notNull(),
    rev: integer('rev').notNull(),
    revision: text('revision').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.scene, table.rev] }),
    check('scene_revisions_rev_check', sql`${table.rev} >= 1`),
  ],
);

/**
 * What the creator decided about a scene (#3020). It lives beside the document because every published build carries a
 * strict copy of the document's schema. A scene without a row is one nobody has decided about yet.
 */
export const sceneSettings = sqliteTable(
  'scene_settings',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    scene: text('scene').notNull(),
    /** The creator's name for it: empty until they give a new scene one, null for a scene that goes by its id. */
    name: text('name'),
    /** JSON: the creator's values for the fields the game declares, by field id. */
    fields: text('fields').notNull().default('{}'),
    inPool: integer('in_pool', { mode: 'boolean' }).notNull(),
    /** The revision the game's own check last saw with these fields, and why it refused the scene, if it did. */
    checkedRev: integer('checked_rev'),
    refused: text('refused'),
    /** They came with the game's files, as a copy's do, and nobody has decided anything here yet. */
    inherited: integer('inherited', { mode: 'boolean' }).notNull().default(false),
    /** A deleted scene keeps its history and its id, because the game's repository may still hold a copy. */
    deletedAt: text('deleted_at'),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.scene] })],
);
