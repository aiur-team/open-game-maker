import { sql } from 'drizzle-orm';
import { blob, check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { games } from './accounts.js';
import { devices } from './devices.js';

export const deviceProfiles = sqliteTable(
  'device_profiles',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    profileId: text('profile_id').notNull(),
    name: text('name').notNull(),
    color: text('color'),
    userId: text('user_id'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.deviceId, table.profileId] })],
);

export const deviceSyncBatches = sqliteTable(
  'device_sync_batches',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id').notNull(),
    accountUserId: text('account_user_id').notNull(),
    source: text('source', { enum: ['wifi', 'file', 'qr'] }).notNull(),
    receivedAt: text('received_at').notNull(),
    recordCount: integer('record_count').notNull().default(0),
    accepted: integer('accepted').notNull().default(0),
    duplicates: integer('duplicates').notNull().default(0),
    flagged: integer('flagged').notNull().default(0),
    rejected: integer('rejected').notNull().default(0),
    unsupported: integer('unsupported').notNull().default(0),
    saveConflicts: integer('save_conflicts').notNull().default(0),
    maxSeq: integer('max_seq'),
  },
  (table) => [
    index('device_sync_batches_device_received_index').on(table.deviceId, table.receivedAt),
    check('device_sync_batches_source_check', sql`${table.source} IN ('wifi', 'file', 'qr')`),
  ],
);

export const deviceRecordReceipts = sqliteTable(
  'device_record_receipts',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    clientSeq: integer('client_seq').notNull(),
    contentSha256: text('content_sha256').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.clientSeq] }),
    check('device_record_receipts_seq_check', sql`${table.clientSeq} >= 0`),
  ],
);

// Snapshot a build's manifest definitions on first use so they survive artifact collection.
export const scoreboardDefs = sqliteTable(
  'scoreboard_defs',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    buildId: text('build_id').notNull(),
    defsJson: text('defs_json').notNull(),
    registeredAt: text('registered_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.buildId] })],
);

export const gameScores = sqliteTable(
  'game_scores',
  {
    id: text('id').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    boardKey: text('board_key').notNull(),
    accountUserId: text('account_user_id').notNull(),
    profileId: text('profile_id'),
    playerName: text('player_name').notNull(),
    value: integer('value').notNull(),
    releaseId: text('release_id'),
    buildId: text('build_id').notNull(),
    // File and QR imports can arrive before pairing, and a score can outlive its device.
    deviceId: text('device_id'),
    clientSeq: integer('client_seq'),
    contentSha256: text('content_sha256').notNull(),
    recordJson: text('record_json'),
    source: text('source', { enum: ['web', 'wifi', 'file', 'qr'] }).notNull(),
    signature: text('signature', { enum: ['valid', 'none', 'invalid', 'session'] }).notNull(),
    flags: text('flags').notNull().default(''),
    review: text('review', { enum: ['auto', 'approved', 'hidden'] })
      .notNull()
      .default('auto'),
    achievedAt: text('achieved_at').notNull(),
    clockTrusted: integer('clock_trusted', { mode: 'boolean' }).notNull(),
    receivedAt: text('received_at').notNull(),
    runJson: text('run_json'),
  },
  (table) => [
    uniqueIndex('game_scores_device_seq_unique').on(table.deviceId, table.clientSeq),
    index('game_scores_board_value_index').on(table.gameId, table.boardKey, table.value),
    index('game_scores_account_index').on(table.accountUserId, table.gameId),
    check('game_scores_source_check', sql`${table.source} IN ('web', 'wifi', 'file', 'qr')`),
    check('game_scores_signature_check', sql`${table.signature} IN ('valid', 'none', 'invalid', 'session')`),
    check('game_scores_review_check', sql`${table.review} IN ('auto', 'approved', 'hidden')`),
    check('game_scores_clock_trusted_check', sql`${table.clockTrusted} IN (0, 1)`),
  ],
);

export const saveImports = sqliteTable(
  'save_imports',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    slotId: text('slot_id', { enum: ['auto', '1', '2', '3'] }).notNull(),
    profileId: text('profile_id'),
    deviceId: text('device_id').notNull(),
    clientSeq: integer('client_seq').notNull(),
    baseRevision: integer('base_revision').notNull(),
    headRevisionAtImport: integer('head_revision_at_import').notNull(),
    saveSchemaVersion: integer('save_schema_version').notNull(),
    buildId: text('build_id').notNull(),
    releaseId: text('release_id'),
    payload: blob('payload', { mode: 'buffer' }).notNull(),
    sha256: text('sha256').notNull(),
    reason: text('reason', { enum: ['stale_base', 'lease_held', 'unmapped_profile'] }).notNull(),
    status: text('status', { enum: ['pending', 'applied', 'dismissed'] })
      .notNull()
      .default('pending'),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at'),
  },
  (table) => [
    uniqueIndex('save_imports_device_seq_unique').on(table.deviceId, table.clientSeq),
    index('save_imports_user_game_status_index').on(table.userId, table.gameId, table.status),
    check('save_imports_slot_check', sql`${table.slotId} IN ('auto', '1', '2', '3')`),
    check('save_imports_reason_check', sql`${table.reason} IN ('stale_base', 'lease_held', 'unmapped_profile')`),
    check('save_imports_status_check', sql`${table.status} IN ('pending', 'applied', 'dismissed')`),
  ],
);

export const deviceUnsupportedRecords = sqliteTable('device_unsupported_records', {
  // Use deviceId:seq or, without a sequence, deviceId:raw:<SHA-256 of rawJson> for the submitting device.
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull(),
  clientSeq: integer('client_seq'),
  v: integer('v').notNull(),
  rawJson: text('raw_json').notNull(),
  receivedAt: text('received_at').notNull(),
});
