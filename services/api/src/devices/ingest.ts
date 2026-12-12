import { createHash } from 'node:crypto';

import { canonicalize } from '@gm/device-sync/device';
import {
  parseDeviceRecord,
  recordId,
  type RecordOutcome,
  type SaveRecord,
  type ScoreboardDef,
  type ScoreRecord,
  type SyncHeader,
} from '@ogm/contracts/scores';
import { schema } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { stableId } from '../design/store.js';
import { encodeSavePayload, ingestSave } from './ingest-saves.js';
import { ingestScore } from './ingest-scores.js';
import { actorForDevice, findDevice, findPlayableGame, reportDeviceRuntime, type DeviceRow } from './store.js';
import { scoreBurstIndexes, verifySignature } from './verify.js';

export type IngestSource = 'wifi' | 'file' | 'qr';
type IngestRequest = {
  device: DeviceRow;
  accountUserId: string;
  source: IngestSource;
  header: SyncHeader;
  records: readonly unknown[];
  now?: Date;
  dryRun?: boolean;
  onNewBest?: (record: ScoreRecord, board: ScoreboardDef) => void;
};
type IngestResponse = {
  results: RecordOutcome[];
  syncedThrough: number;
  batchId: string | null;
  profileMappings: Map<string, string | null>;
  newUnsupported: number;
};
type Candidate = {
  record: ScoreRecord | SaveRecord;
  position: number;
  repeated: number[];
  branchId: string;
  recordJson: string;
  digest: string;
  savePayload: Buffer | null;
};

class PreviewRollback extends Error {
  constructor(readonly result: IngestResponse) {
    super('preview rollback');
  }
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function metadata(raw: unknown, deviceId: string): { id?: string; seq?: number; mismatch: boolean } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { mismatch: false };
  const { device, id, seq } = raw as Record<string, unknown>;
  if (device !== undefined && device !== deviceId) return { mismatch: true };
  if (
    device === deviceId &&
    typeof seq === 'number' &&
    Number.isSafeInteger(seq) &&
    seq >= 0 &&
    id === recordId(deviceId, seq)
  ) {
    return { id, seq, mismatch: false };
  }
  return { mismatch: false };
}

function upsertProfiles(deps: AppDeps, header: SyncHeader, owner: string, now: Date): Map<string, string | null> {
  const { sqlite } = deps;
  const list = sqlite.prepare<[string], { profile_id: string; user_id: string | null }>(
    'SELECT profile_id, user_id FROM device_profiles WHERE device_id = ?',
  );
  const previous = list.all(header.device);
  const incoming = new Map(header.profiles.map((profile) => [profile.profileId, profile]));
  const defaultOwner = previous.length === 0 && incoming.size === 1 ? owner : null;
  const write = sqlite.prepare(
    `INSERT INTO device_profiles (device_id, profile_id, name, color, user_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(device_id, profile_id) DO UPDATE SET name = excluded.name, color = excluded.color`,
  );
  for (const { profileId, name, color, createdAt } of incoming.values()) {
    write.run(header.device, profileId, name, color ?? null, defaultOwner, createdAt ?? now.toISOString());
  }
  return new Map(list.all(header.device).map(({ profile_id, user_id }) => [profile_id, user_id]));
}

function outcomeCounts(results: RecordOutcome[]) {
  const counts = { accepted: 0, duplicates: 0, flagged: 0, rejected: 0, unsupported: 0, saveConflicts: 0 };
  for (const { status } of results) {
    switch (status) {
      case 'accepted':
      case 'save_applied':
        counts.accepted += 1;
        break;
      case 'duplicate':
        counts.duplicates += 1;
        break;
      case 'flagged':
        counts.flagged += 1;
        break;
      case 'rejected':
        counts.rejected += 1;
        break;
      case 'unsupported':
        counts.unsupported += 1;
        break;
      case 'save_conflict':
        counts.saveConflicts += 1;
        break;
    }
  }
  return counts;
}

function saveSlotKey(record: SaveRecord): string {
  return JSON.stringify([record.game, record.profile, record.slot]);
}

export function ingestDeviceRecords(deps: AppDeps, input: IngestRequest): IngestResponse {
  const { db, sqlite } = deps;
  const { accountUserId, header, source } = input;
  const now = input.now ?? new Date();
  const receivedAt = now.toISOString();
  const seqReuse = new Set<number>();
  const result = sqlite.transaction((): IngestResponse => {
    const device = findDevice(db, input.device.id);
    if (!device || device.revokedAt !== null || device.userId !== accountUserId) {
      throw new HttpError(401, 'unauthenticated');
    }
    if (device.id !== header.device || device.publicKey !== header.publicKey)
      throw new HttpError(403, 'device_mismatch');
    if (header.sig !== undefined && !verifySignature(header, device.publicKey))
      throw new HttpError(422, 'bad_signature');

    const actor = actorForDevice(db, { kind: 'device', userId: accountUserId, deviceId: device.id });
    const profiles = upsertProfiles(deps, header, accountUserId, now);
    const lookupReceipt = sqlite.prepare<[string, number, string, number], { content_sha256: string }>(
      `SELECT content_sha256 FROM device_record_receipts WHERE device_id = ? AND client_seq = ?
       UNION ALL SELECT content_sha256 FROM game_scores WHERE device_id = ? AND client_seq = ? LIMIT 1`,
    );
    // Older saves contain a payload digest only. A browser's idempotency identity is scoped to its account.
    const legacySave = sqlite.prepare<[string, number, string, string, number, string]>(
      `SELECT 1 FROM save_imports WHERE device_id = ? AND client_seq = ? AND user_id = ?
       UNION ALL SELECT 1 FROM save_revisions WHERE device_id = ? AND client_seq = ? AND user_id = ? LIMIT 1`,
    );
    const writeReceipt = sqlite.prepare(
      'INSERT INTO device_record_receipts (device_id, client_seq, content_sha256) VALUES (?, ?, ?)',
    );
    const testedBuild = sqlite.prepare<[string, string], { branch_id: string }>(
      "SELECT branch_id FROM builds WHERE game_id = ? AND id = ? AND status = 'tested'",
    );
    const namedRelease = sqlite.prepare<[string, string, string]>(
      'SELECT 1 FROM releases WHERE game_id = ? AND build_id = ? AND id = ?',
    );
    const eligible = new Map<number, Candidate>();
    const playable = new Map<string, boolean>();
    const results: (RecordOutcome | undefined)[] = Array.from({ length: input.records.length });
    let maxSeq: number | undefined;
    let newUnsupported = 0;

    const reused = (record: { id: string; seq: number }): RecordOutcome => {
      seqReuse.add(record.seq);
      return { id: record.id, status: 'rejected', reason: 'seq_reused' };
    };

    for (const [position, raw] of input.records.entries()) {
      const meta = metadata(raw, device.id);
      if (meta.mismatch) {
        results[position] = { status: 'rejected', reason: 'device_mismatch' };
        continue;
      }
      if (meta.seq !== undefined) maxSeq = Math.max(maxSeq ?? 0, meta.seq);
      const parsed = parseDeviceRecord(raw);
      if (parsed.status === 'unsupported') {
        const rawJson = JSON.stringify(raw);
        const stored = db
          .insert(schema.deviceUnsupportedRecords)
          .values({
            id: meta.id ?? `${device.id}:raw:${hash(rawJson)}`,
            deviceId: device.id,
            clientSeq: meta.seq,
            v: parsed.v,
            rawJson,
            receivedAt,
          })
          .onConflictDoNothing()
          .run();
        newUnsupported += stored.changes;
        results[position] = { status: 'unsupported', id: meta.id };
        continue;
      }
      if (parsed.status === 'invalid' || parsed.record.type === 'header') {
        results[position] = { status: 'rejected', reason: 'invalid', id: meta.id };
        continue;
      }
      const record = parsed.record;
      if (record.device !== device.id) {
        results[position] = { id: record.id, status: 'rejected', reason: 'device_mismatch' };
        continue;
      }
      let recordJson: string;
      try {
        recordJson = canonicalize(record);
        if (record.type === 'save' && record.data === undefined) throw new TypeError('Missing save data');
      } catch {
        results[position] = { id: record.id, status: 'rejected', reason: 'invalid' };
        continue;
      }
      const digest = hash(recordJson);
      const persisted = lookupReceipt.get(device.id, record.seq, device.id, record.seq);
      if (persisted) {
        results[position] =
          persisted.content_sha256 === digest ? { id: record.id, status: 'duplicate' } : reused(record);
        continue;
      }
      const saveOwner = profiles.get(record.profile) ?? accountUserId;
      if (legacySave.get(device.id, record.seq, saveOwner, device.id, record.seq, saveOwner)) {
        results[position] = reused(record);
        continue;
      }
      const pending = eligible.get(record.seq);
      if (pending) {
        if (pending.digest === digest) pending.repeated.push(position);
        else results[position] = reused(record);
        continue;
      }
      if (!playable.has(record.game)) playable.set(record.game, Boolean(findPlayableGame(db, actor, record.game)));
      const branch = playable.get(record.game) ? testedBuild.get(record.game, record.build) : undefined;
      let denied: string | undefined;
      if (!playable.get(record.game)) denied = 'game_not_playable';
      else if (!branch) denied = 'unknown_build';
      else if (record.release !== undefined && !namedRelease.get(record.game, record.build, record.release))
        denied = 'unknown_release';
      else if (record.type === 'save' && !verifySignature(record, device.publicKey))
        denied = record.sig ? 'bad_signature' : 'unsigned';
      if (denied !== undefined) {
        results[position] = { id: record.id, status: 'rejected', reason: denied };
        continue;
      }
      const savePayload = record.type === 'save' ? encodeSavePayload(record) : null;
      if (record.type === 'save' && savePayload === null) {
        results[position] = { id: record.id, status: 'rejected', reason: 'save_too_large' };
        continue;
      }
      eligible.set(record.seq, {
        record,
        position,
        repeated: [],
        branchId: branch!.branch_id,
        recordJson,
        digest,
        savePayload,
      });
    }

    const ordered = [...eligible.values()].sort((left, right) => left.record.seq - right.record.seq);
    const scores: ScoreRecord[] = [];
    const newest = new Map<string, number>();
    for (const { record } of ordered) {
      if (record.type === 'score') scores.push(record);
      else newest.set(saveSlotKey(record), record.seq);
    }
    const bursts = scoreBurstIndexes(scores);
    let scoreIndex = 0;
    for (const { record, position, repeated, branchId, recordJson, digest, savePayload } of ordered) {
      const profileUserId = profiles.get(record.profile) ?? null;
      let outcome: RecordOutcome;
      if (record.type === 'score') {
        outcome = ingestScore(deps, record, {
          accountUserId: profileUserId ?? accountUserId,
          publicKey: device.publicKey,
          source,
          now,
          recordJson,
          digest,
          burst: bursts.has(scoreIndex++),
          onNewBest: input.onNewBest,
        });
      } else if (newest.get(saveSlotKey(record)) !== record.seq) {
        outcome = { id: record.id, status: 'duplicate', reason: 'superseded' };
      } else outcome = ingestSave(deps, record, savePayload!, { accountUserId, profileUserId, branchId, now });

      const rejected = outcome.status === 'rejected';
      if (!rejected) writeReceipt.run(device.id, record.seq, digest);
      else if (outcome.reason === 'seq_reused') seqReuse.add(record.seq);
      results[position] = outcome;
      for (const retry of repeated) results[retry] = rejected ? outcome : { id: record.id, status: 'duplicate' };
    }

    const confirmed = results.map((outcome) => {
      if (!outcome) throw new Error('Device ingest did not produce a result for an input record');
      return outcome;
    });
    const previousMax =
      input.records.length === 0
        ? sqlite
            .prepare<[string], { max_seq: number | null }>(
              'SELECT max(max_seq) AS max_seq FROM device_sync_batches WHERE device_id = ?',
            )
            .get(device.id)?.max_seq
        : undefined;
    const batchId = stableId('dsb', now);
    const syncedThrough = maxSeq ?? previousMax ?? 0;
    db.insert(schema.deviceSyncBatches)
      .values({
        id: batchId,
        accountUserId,
        deviceId: device.id,
        source,
        receivedAt,
        recordCount: confirmed.length,
        maxSeq: syncedThrough,
        ...outcomeCounts(confirmed),
      })
      .run();
    reportDeviceRuntime(db, device, header.runtime);
    const response = { results: confirmed, syncedThrough, profileMappings: profiles, newUnsupported };
    if (input.dryRun) throw new PreviewRollback({ ...response, batchId: null });
    return { ...response, batchId };
  });
  try {
    const committed = result.immediate();
    for (const seq of seqReuse) deps.log({ event: 'device-seq-reused', deviceId: input.device.id, seq });
    return committed;
  } catch (error) {
    if (error instanceof PreviewRollback) return error.result;
    throw error;
  }
}
