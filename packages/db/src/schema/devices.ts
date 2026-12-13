import { sql } from 'drizzle-orm';
import { check, index, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { user } from './auth.js';

export const devicePairings = sqliteTable(
  'device_pairings',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['bundle', 'device_code'] }).notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    gameIdsJson: text('game_ids_json', { mode: 'json' }).$type<string[]>().notNull().default([]),
    exportId: text('export_id'),
    // These columns hold an optional pre-binding and record the winning device when the claim is consumed.
    deviceId: text('device_id'),
    publicKey: text('public_key'),
    expiresAt: text('expires_at').notNull(),
    consumedAt: text('consumed_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('device_pairings_user_index').on(table.userId),
    check('device_pairings_kind_check', sql`${table.kind} IN ('bundle', 'device_code')`),
    check('device_pairings_binding_check', sql`(${table.deviceId} IS NULL) = (${table.publicKey} IS NULL)`),
    check('device_pairings_consumed_check', sql`${table.consumedAt} IS NULL OR ${table.deviceId} IS NOT NULL`),
  ],
);

export const devices = sqliteTable(
  'devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['miyoo', 'steamdeck', 'other'] }).notNull(),
    publicKey: text('public_key').notNull(),
    tokenHash: text('token_hash'),
    // Only the pairing that issued the current credential can retry its lost response.
    pairingId: text('pairing_id').references(() => devicePairings.id, { onDelete: 'set null' }),
    runtime: text('runtime'),
    pairedVia: text('paired_via', { enum: ['bundle', 'device_code', 'file'] }).notNull(),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at'),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    uniqueIndex('devices_public_key_unique').on(table.publicKey),
    uniqueIndex('devices_token_hash_unique').on(table.tokenHash),
    index('devices_user_index').on(table.userId),
    check('devices_kind_check', sql`${table.kind} IN ('miyoo', 'steamdeck', 'other')`),
    check('devices_paired_via_check', sql`${table.pairedVia} IN ('bundle', 'device_code', 'file')`),
    check('devices_revoked_token_check', sql`${table.revokedAt} IS NULL OR ${table.tokenHash} IS NULL`),
  ],
);
