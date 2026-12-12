import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import type { RecordOutcome, SaveRecord } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { stableId } from '../design/store.js';
import { acquirePlayLease, LeaseHeld } from '../saves/lease.js';
import { putSaveRevision, StaleRevision } from '../saves/store.js';

type SaveContext = { accountUserId: string; profileUserId: string | null; branchId: string; now: Date };
type ConflictReason = (typeof schema.saveImports.$inferInsert)['reason'];
const maxCompressedSaveBytes = 512 * 1024;

class SaveSequenceCollision extends Error {}

export function encodeSavePayload(record: SaveRecord): Buffer | null {
  const payload = gzipSync(JSON.stringify({ saveSchemaVersion: record.saveSchemaVersion, data: record.data }));
  return payload.byteLength <= maxCompressedSaveBytes ? payload : null;
}

export function ingestSave(deps: AppDeps, record: SaveRecord, payload: Buffer, context: SaveContext): RecordOutcome {
  const { accountUserId, profileUserId, branchId, now } = context;
  const { db, sqlite } = deps;

  const conflict = (reason: ConflictReason, headRevision: number): RecordOutcome => {
    const importId = stableId('imp', now);
    db.insert(schema.saveImports)
      .values({
        id: importId,
        userId: profileUserId ?? accountUserId,
        gameId: record.game,
        slotId: record.slot,
        profileId: record.profile,
        deviceId: record.device,
        clientSeq: record.seq,
        baseRevision: record.baseRevision,
        headRevisionAtImport: headRevision,
        saveSchemaVersion: record.saveSchemaVersion,
        buildId: record.build,
        releaseId: record.release,
        payload,
        sha256: createHash('sha256').update(payload).digest('hex'),
        reason,
        createdAt: now.toISOString(),
      })
      .run();
    return { id: record.id, status: 'save_conflict', importId, headRevision };
  };

  if (profileUserId === null) return conflict('unmapped_profile', 0);
  const head =
    sqlite
      .prepare<[string, string, string], { head_revision: number }>(
        'SELECT head_revision FROM save_slots WHERE user_id = ? AND game_id = ? AND slot_id = ?',
      )
      .get(profileUserId, record.game, record.slot)?.head_revision ?? 0;
  if (head !== record.baseRevision) return conflict('stale_base', head);

  try {
    const result = sqlite.transaction(() => {
      acquirePlayLease(
        sqlite,
        { userId: profileUserId, gameId: record.game, deviceId: record.device, tabId: record.device },
        { now, ttlMs: 1 },
      );
      const saved = putSaveRevision(sqlite, {
        userId: profileUserId,
        gameId: record.game,
        slotId: record.slot,
        ifMatch: record.baseRevision,
        buildId: record.build,
        releaseId: record.release,
        branchId,
        deviceId: record.device,
        clientSeq: record.seq,
        reason: record.reason,
        saveSchemaVersion: record.saveSchemaVersion,
        payload,
        now,
      });
      // The browser save idempotency key is not a receipt for a signed device envelope.
      if (saved.replayed) throw new SaveSequenceCollision();
      return saved;
    })();
    return { id: record.id, status: 'save_applied', revision: result.revision };
  } catch (error) {
    if (error instanceof LeaseHeld) return conflict('lease_held', head);
    if (error instanceof StaleRevision) return conflict('stale_base', error.headRevision);
    if (error instanceof SaveSequenceCollision) return { id: record.id, status: 'rejected', reason: 'seq_reused' };
    throw error;
  }
}
