import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import { SaveSlotSchema } from '@ogm/contracts';
import type { SaveRevision, SaveRevisionSummary, SaveSlot } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

import { isImportedGzip } from './imported-gzip.js';
import { assertPlayLease } from './lease.js';

export type SaveSlotId = SaveSlot['slotId'];
export type SaveReason = SaveRevision['reason'];

export type PutSaveRevisionInput = {
  userId: string;
  gameId: string;
  slotId: SaveSlotId;
  ifMatch: number;
  payload: Uint8Array;
  branchId: string;
  buildId: string;
  releaseId?: string;
  saveSchemaVersion: number;
  deviceId: string;
  clientSeq: number;
  reason: SaveReason;
  label?: string;
  migratedFromRevision?: number;
  now?: Date;
  /** Test seam; API callers use the instance defaults. */
  quota?: SaveQuota;
};

export type SaveQuota = { game: number; user: number; instance: number };
const DEFAULT_QUOTA: SaveQuota = { game: 256 * 1024 ** 2, user: 512 * 1024 ** 2, instance: 2 * 1024 ** 3 };

export class SaveQuotaExceeded extends Error {
  constructor() {
    super('save quota exceeded');
    this.name = 'SaveQuotaExceeded';
  }
}

type RevisionRow = {
  user_id: string;
  game_id: string;
  slot_id: string;
  revision: number;
  branch_id: string;
  build_id: string;
  release_id: string | null;
  save_schema_version: number;
  payload: Buffer;
  sha256: string;
  device_id: string;
  client_seq: number;
  reason: SaveReason;
  migrated_from_revision: number | null;
  created_at: string;
};

export type StoredSaveSlot = {
  userId: string;
  gameId: string;
  slotId: SaveSlotId;
  kind: SaveSlot['kind'];
  label?: string;
  headRevision: number;
  headSchema: number;
  savedAt: string;
  buildId: string;
  thumbnail?: string;
};

function saveThumbnail(payload: Buffer | null): string | undefined {
  if (payload === null || isImportedGzip(payload)) return undefined;
  try {
    const decoded = gunzipSync(payload, { maxOutputLength: 8 * 1024 * 1024 });
    const parsed: unknown = JSON.parse(decoded.toString('utf8'));
    const thumbnail =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).thumbnail : undefined;
    const result = SaveSlotSchema.shape.thumbnail.safeParse(thumbnail);
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export class StaleRevision extends Error {
  constructor(readonly headRevision: number) {
    super(`stale save revision; slot head is ${headRevision}`);
    this.name = 'StaleRevision';
  }
}

export class SaveNotFound extends Error {
  constructor() {
    super('save revision not found');
    this.name = 'SaveNotFound';
  }
}

/** Idempotency is checked after the lease, before any current-head compatibility rule. */
export function findSaveReplay(
  sqlite: Sqlite,
  input: {
    userId: string;
    gameId: string;
    slotId: SaveSlotId;
    deviceId: string;
    clientSeq: number;
    now?: Date;
  },
): number | undefined {
  assertPlayLease(sqlite, {
    userId: input.userId,
    gameId: input.gameId,
    deviceId: input.deviceId,
    now: input.now ?? new Date(),
  });
  return sqlite
    .prepare<[string, string, SaveSlotId, string, number], { revision: number }>(
      `SELECT revision FROM save_revisions WHERE user_id = ? AND game_id = ? AND slot_id = ? AND device_id = ? AND client_seq = ?`,
    )
    .get(input.userId, input.gameId, input.slotId, input.deviceId, input.clientSeq)?.revision;
}

function revisionFromRow(row: RevisionRow): SaveRevision {
  return {
    userId: row.user_id,
    gameId: row.game_id,
    slotId: row.slot_id,
    revision: row.revision,
    branchId: row.branch_id,
    buildId: row.build_id,
    releaseId: row.release_id ?? undefined,
    saveSchemaVersion: row.save_schema_version,
    payload: new Uint8Array(row.payload),
    sha256: row.sha256,
    deviceId: row.device_id,
    clientSeq: row.client_seq,
    reason: row.reason,
    migratedFromRevision: row.migrated_from_revision ?? undefined,
    createdAt: row.created_at,
  };
}

function prunableBytes(sqlite: Sqlite, input: PutSaveRevisionInput, revision: number): number {
  return (
    sqlite
      .prepare<[string, string, SaveSlotId, number, string, string, SaveSlotId, number], { bytes: number }>(
        `SELECT COALESCE(SUM(length(payload)), 0) AS bytes FROM save_revisions
     WHERE user_id = ? AND game_id = ? AND slot_id = ? AND revision <= ? AND migrated_from_revision IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM save_kept_revisions k
         WHERE k.user_id = save_revisions.user_id AND k.game_id = save_revisions.game_id
           AND k.slot_id = save_revisions.slot_id AND k.revision = save_revisions.revision
       )
       AND revision NOT IN (
         SELECT migrated_from_revision FROM save_revisions
         WHERE user_id = ? AND game_id = ? AND slot_id = ? AND migrated_from_revision IS NOT NULL
       ) AND revision != ?`,
      )
      .get(
        input.userId,
        input.gameId,
        input.slotId,
        revision - 5,
        input.userId,
        input.gameId,
        input.slotId,
        input.migratedFromRevision ?? -1,
      )?.bytes ?? 0
  );
}

export function putSaveRevision(sqlite: Sqlite, input: PutSaveRevisionInput): { revision: number; replayed: boolean } {
  const now = input.now ?? new Date();
  return sqlite
    .transaction(() => {
      const replay = findSaveReplay(sqlite, { ...input, now });
      if (replay !== undefined) return { revision: replay, replayed: true };

      sqlite
        .prepare(
          `INSERT OR IGNORE INTO save_slots (user_id, game_id, slot_id, kind, label, head_revision)
           VALUES (?, ?, ?, ?, ?, 0)`,
        )
        .run(
          input.userId,
          input.gameId,
          input.slotId,
          input.slotId === 'auto' ? 'auto' : 'manual',
          input.label ?? null,
        );
      const slot = sqlite
        .prepare<[string, string, SaveSlotId], { head_revision: number }>(
          'SELECT head_revision FROM save_slots WHERE user_id = ? AND game_id = ? AND slot_id = ?',
        )
        .get(input.userId, input.gameId, input.slotId);
      const headRevision = slot?.head_revision ?? 0;
      if (input.ifMatch !== headRevision) throw new StaleRevision(headRevision);

      const revision = headRevision + 1;
      const prunable = prunableBytes(sqlite, input, revision);
      const totals = sqlite
        .prepare<[string, string, string], { instance: number; user: number; game: number }>(
          `SELECT COALESCE(SUM(length(payload)), 0) AS instance,
                COALESCE(SUM(CASE WHEN user_id = ? THEN length(payload) ELSE 0 END), 0) AS user,
                COALESCE(SUM(CASE WHEN user_id = ? AND game_id = ? THEN length(payload) ELSE 0 END), 0) AS game
         FROM save_revisions`,
        )
        .get(input.userId, input.userId, input.gameId)!;
      const quota = input.quota ?? DEFAULT_QUOTA;
      if (
        totals.instance - prunable + input.payload.byteLength > quota.instance ||
        totals.user - prunable + input.payload.byteLength > quota.user ||
        totals.game - prunable + input.payload.byteLength > quota.game
      )
        throw new SaveQuotaExceeded();
      sqlite
        .prepare(
          `INSERT INTO save_revisions
             (user_id, game_id, slot_id, revision, branch_id, build_id, release_id,
              save_schema_version, payload, sha256, device_id, client_seq, reason,
              migrated_from_revision, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.userId,
          input.gameId,
          input.slotId,
          revision,
          input.branchId,
          input.buildId,
          input.releaseId ?? null,
          input.saveSchemaVersion,
          Buffer.from(input.payload),
          createHash('sha256').update(input.payload).digest('hex'),
          input.deviceId,
          input.clientSeq,
          input.reason,
          input.migratedFromRevision ?? null,
          now.toISOString(),
        );
      sqlite
        .prepare(
          `UPDATE save_slots SET head_revision = ?, label = COALESCE(?, label)
           WHERE user_id = ? AND game_id = ? AND slot_id = ? AND head_revision = ?`,
        )
        .run(revision, input.label ?? null, input.userId, input.gameId, input.slotId, headRevision);

      sqlite
        .prepare(
          `DELETE FROM save_revisions
           WHERE user_id = ? AND game_id = ? AND slot_id = ? AND revision <= ? AND migrated_from_revision IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM save_kept_revisions k
         WHERE k.user_id = save_revisions.user_id AND k.game_id = save_revisions.game_id
           AND k.slot_id = save_revisions.slot_id AND k.revision = save_revisions.revision
       )
             AND revision NOT IN (
               SELECT migrated_from_revision FROM save_revisions
               WHERE user_id = ? AND game_id = ? AND slot_id = ? AND migrated_from_revision IS NOT NULL
             )`,
        )
        .run(input.userId, input.gameId, input.slotId, revision - 5, input.userId, input.gameId, input.slotId);
      return { revision, replayed: false };
    })
    .immediate();
}

export function getSaveRevision(
  sqlite: Sqlite,
  userId: string,
  gameId: string,
  slotId: SaveSlotId,
  revision?: number,
): SaveRevision {
  const row =
    revision === undefined
      ? sqlite
          .prepare<[string, string, SaveSlotId], RevisionRow>(
            `SELECT r.* FROM save_revisions r
           JOIN save_slots s ON s.user_id = r.user_id AND s.game_id = r.game_id
             AND s.slot_id = r.slot_id AND s.head_revision = r.revision
           WHERE r.user_id = ? AND r.game_id = ? AND r.slot_id = ?`,
          )
          .get(userId, gameId, slotId)
      : sqlite
          .prepare<[string, string, SaveSlotId, number], RevisionRow>(
            `SELECT * FROM save_revisions
           WHERE user_id = ? AND game_id = ? AND slot_id = ? AND revision = ?`,
          )
          .get(userId, gameId, slotId, revision);
  if (!row) throw new SaveNotFound();
  return revisionFromRow(row);
}

const MAX_KEPT_PER_SLOT = 5;

export class KeepLimitReached extends Error {
  constructor() {
    super('too many kept save revisions');
    this.name = 'KeepLimitReached';
  }
}

/** Keep one of the player's own revisions for good: pruning skips it, and it still counts toward the quota. */
export function keepSaveRevision(
  sqlite: Sqlite,
  userId: string,
  gameId: string,
  slotId: SaveSlotId,
  revision: number,
): void {
  const key = [userId, gameId, slotId, revision] as const;
  sqlite
    .transaction(() => {
      const present = sqlite
        .prepare('SELECT 1 FROM save_revisions WHERE user_id = ? AND game_id = ? AND slot_id = ? AND revision = ?')
        .get(...key);
      if (!present) throw new SaveNotFound();
      const kept = sqlite
        .prepare<[number, string, string, SaveSlotId], { already: number; count: number }>(
          `SELECT COALESCE(MAX(revision = ?), 0) AS already, COUNT(*) AS count FROM save_kept_revisions
           WHERE user_id = ? AND game_id = ? AND slot_id = ?`,
        )
        .get(revision, userId, gameId, slotId)!;
      if (kept.already) return;
      // Kept saves are never released, so each slot keeps only a few: the player's own quota stays usable.
      if (kept.count >= MAX_KEPT_PER_SLOT) throw new KeepLimitReached();
      sqlite
        .prepare('INSERT INTO save_kept_revisions (user_id, game_id, slot_id, revision) VALUES (?, ?, ?, ?)')
        .run(...key);
    })
    .immediate();
}

/** Recovery can view a branch's latest retained save while writes still target the global slot head. */
export function listSaveSlots(sqlite: Sqlite, userId: string, gameId: string, branchId?: string): StoredSaveSlot[] {
  return sqlite
    .prepare<
      [string | null, string | null, string, string],
      {
        user_id: string;
        game_id: string;
        slot_id: SaveSlotId;
        kind: SaveSlot['kind'];
        label: string | null;
        head_revision: number;
        head_schema: number;
        saved_at: string;
        build_id: string;
        payload: Buffer;
      }
    >(
      `SELECT s.user_id, s.game_id, s.slot_id, s.kind, s.label, r.revision AS head_revision,
              r.save_schema_version AS head_schema, r.created_at AS saved_at, r.build_id, r.payload
       FROM save_slots s
       JOIN save_revisions r ON r.user_id = s.user_id AND r.game_id = s.game_id
         AND r.slot_id = s.slot_id
         AND r.revision = CASE WHEN ? IS NULL THEN s.head_revision ELSE (
           SELECT MAX(b.revision) FROM save_revisions b
           WHERE b.user_id = s.user_id AND b.game_id = s.game_id AND b.slot_id = s.slot_id AND b.branch_id = ?
         ) END
       WHERE s.user_id = ? AND s.game_id = ?
       ORDER BY CASE s.slot_id WHEN 'auto' THEN 0 ELSE CAST(s.slot_id AS INTEGER) END`,
    )
    .all(branchId ?? null, branchId ?? null, userId, gameId)
    .map((row) => ({
      userId: row.user_id,
      gameId: row.game_id,
      slotId: row.slot_id,
      kind: row.kind,
      label: row.label ?? undefined,
      headRevision: row.head_revision,
      headSchema: row.head_schema,
      savedAt: row.saved_at,
      buildId: row.build_id,
      thumbnail: saveThumbnail(row.payload),
    }));
}

type StoredSaveRevisionSummary = Pick<
  SaveRevisionSummary,
  'revision' | 'buildId' | 'savedAt' | 'thumbnail' | 'releaseVersion'
> & {
  saveSchemaVersion: number;
};

export function listSaveRevisionSummaries(
  sqlite: Sqlite,
  userId: string,
  gameId: string,
  slotId: SaveSlotId,
  options?: { branchId?: string; previews?: { before: number; schema: number; migratesFrom?: number } },
): StoredSaveRevisionSummary[] {
  const { branchId, previews } = options ?? {};
  return sqlite
    .prepare<
      [number | null, number | null, number | null, string, string, SaveSlotId, string | null, string | null],
      Omit<StoredSaveRevisionSummary, 'thumbnail' | 'releaseVersion'> & {
        releaseVersion: string | null;
        screenshotPayload: Buffer | null;
      }
    >(
      `SELECT r.revision, r.build_id AS buildId, r.created_at AS savedAt, r.save_schema_version AS saveSchemaVersion,
              (SELECT v.version FROM releases v
               WHERE v.game_id = r.game_id AND v.build_id = r.build_id
                 AND (r.release_id IS NULL OR v.id = r.release_id) AND v.published_at <= r.created_at
               ORDER BY v.seq DESC LIMIT 1) AS releaseVersion,
              CASE WHEN r.revision < ? AND (r.save_schema_version = ? OR r.save_schema_version = ?)
                THEN r.payload END AS screenshotPayload
       FROM save_revisions r
       WHERE r.user_id = ? AND r.game_id = ? AND r.slot_id = ? AND (? IS NULL OR r.branch_id = ?)
       ORDER BY r.revision DESC`,
    )
    .all(
      previews?.before ?? null,
      previews?.schema ?? null,
      previews?.migratesFrom ?? null,
      userId,
      gameId,
      slotId,
      branchId ?? null,
      branchId ?? null,
    )
    .map(({ releaseVersion, screenshotPayload, ...summary }) => ({
      ...summary,
      releaseVersion: releaseVersion ?? undefined,
      thumbnail: saveThumbnail(screenshotPayload),
    }));
}

export function countSavesAboveSchema(sqlite: Sqlite, gameId: string, schema: number): number {
  return (
    sqlite
      .prepare<[string, number], { count: number }>(
        `SELECT COUNT(*) AS count FROM save_slots s
         JOIN save_revisions r ON r.user_id = s.user_id AND r.game_id = s.game_id
           AND r.slot_id = s.slot_id AND r.revision = s.head_revision
         WHERE s.game_id = ? AND r.save_schema_version > ?`,
      )
      .get(gameId, schema)?.count ?? 0
  );
}
