import { gunzipSync, gzipSync } from 'node:zlib';

import { chainHash } from '@gm/device-sync/device';
import { DeviceSyncResponseSchema, parseDeviceRecord, type SyncHeader } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { asc } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { ingestDeviceRecords } from '../src/devices/ingest.js';
import { acquirePlayLease } from '../src/saves/lease.js';
import { getSaveRevision, putSaveRevision, SaveNotFound } from '../src/saves/store.js';
import { deviceSyncFixture, other, otherGame, syncAt } from './device-sync-fixture.js';
import { ids } from './release-fixtures.js';

function fixture() {
  const base = deviceSyncFixture();
  const ingest = (records: unknown[], options: { now?: Date; header?: SyncHeader; dryRun?: boolean } = {}) =>
    ingestDeviceRecords(base.deps, {
      device: base.device,
      accountUserId: ids.user,
      source: 'wifi',
      header: base.header(),
      now: syncAt,
      records,
      ...options,
    });
  return { ...base, ingest };
}

it('stores a signed chain in sequence order and preserves the submitted order of every outcome', () => {
  const { deps, device, ingest, score } = fixture();
  const first = score(4);
  const second = score(7, { prev: chainHash(first), value: 200 });
  const future = { v: 2, type: 'score', device: device.id };
  const { results, syncedThrough } = ingest([second, null, first, future]);
  expect(DeviceSyncResponseSchema.parse({ results, syncedThrough })).toMatchObject({
    results: [
      { id: second.id, status: 'accepted', flags: [] },
      { status: 'rejected', reason: 'invalid' },
      { id: first.id, status: 'accepted', flags: [] },
      { status: 'unsupported' },
    ],
    syncedThrough: 7,
  });
  const rows = deps.db.select().from(schema.gameScores).orderBy(asc(schema.gameScores.clientSeq)).all();
  expect(rows).toMatchObject([
    { id: first.id, signature: 'valid', source: 'wifi', flags: '' },
    { id: second.id, signature: 'valid', source: 'wifi', flags: '' },
  ]);
  expect(deps.db.select().from(schema.deviceUnsupportedRecords).get()).toMatchObject({
    deviceId: device.id,
    clientSeq: null,
    v: 2,
    rawJson: JSON.stringify(future),
  });
  expect(ingest([second, first]).results).toEqual([
    { id: second.id, status: 'duplicate' },
    { id: first.id, status: 'duplicate' },
  ]);
  expect(ingest([score(4, { value: 999 })]).results[0]).toMatchObject({ status: 'rejected', reason: 'seq_reused' });
  expect(deps.lines).toContainEqual({ event: 'device-seq-reused', deviceId: device.id, seq: 4 });
});

it('acknowledges the identical save after pruning, and rejects changed or cross-kind sequence reuse', () => {
  const { deps, ingest, save, score } = fixture();
  const first = save(1, 0);
  for (let revision = 1; revision <= 6; revision += 1) {
    const record = revision === 1 ? first : save(revision, revision - 1);
    expect(ingest([record]).results[0]).toMatchObject({ status: 'save_applied', revision });
  }
  const { sqlite, db } = deps;
  expect(() => getSaveRevision(sqlite, ids.user, ids.game, 'auto', 1)).toThrow(SaveNotFound);
  expect(ingest([first])).toMatchObject({ results: [{ id: first.id, status: 'duplicate' }], syncedThrough: 1 });
  expect(ingest([save(1, 0, { data: { level: 70 } })]).results[0]).toMatchObject({
    status: 'rejected',
    reason: 'seq_reused',
  });
  expect(ingest([score(1)]).results[0]).toMatchObject({ status: 'rejected', reason: 'seq_reused' });
  expect(ingest([]).syncedThrough).toBe(6);
  expect(db.select().from(schema.deviceRecordReceipts).all()).toHaveLength(6);
  expect(db.select().from(schema.saveImports).all()).toEqual([]);
  expect(getSaveRevision(sqlite, ids.user, ids.game, 'auto').revision).toBe(6);
});

it('reserves attributable legacy saves without using another account’s idempotency key', () => {
  const { deps, device, ingest, save, score } = fixture();
  const payload = gzipSync(JSON.stringify({ saveSchemaVersion: 1, data: { level: 9 } }));
  const legacy = (userId: string, gameId: string, clientSeq: number) => {
    acquirePlayLease(deps.sqlite, { userId, gameId, deviceId: device.id, tabId: device.id }, { now: syncAt });
    putSaveRevision(deps.sqlite, {
      userId,
      gameId,
      clientSeq,
      slotId: 'auto',
      ifMatch: 0,
      branchId: ids.main,
      buildId: ids.build,
      deviceId: device.id,
      payload,
      reason: 'pause',
      saveSchemaVersion: 1,
      now: syncAt,
    });
  };
  legacy(ids.user, ids.game, 7);
  legacy(other.userId, otherGame, 8);
  deps.db
    .insert(schema.saveImports)
    .values({
      id: 'legacy-import',
      userId: ids.user,
      gameId: ids.game,
      slotId: 'auto',
      deviceId: device.id,
      clientSeq: 9,
      baseRevision: 0,
      headRevisionAtImport: 1,
      saveSchemaVersion: 1,
      buildId: ids.build,
      payload,
      sha256: 'a'.repeat(64),
      reason: 'stale_base',
      createdAt: syncAt.toISOString(),
    })
    .run();

  expect(ingest([score(7), score(8), save(9, 0, { slot: '1' })]).results).toMatchObject([
    { status: 'rejected', reason: 'seq_reused' },
    { status: 'accepted' },
    { status: 'rejected', reason: 'seq_reused' },
  ]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toMatchObject([{ clientSeq: 8 }]);
  expect(getSaveRevision(deps.sqlite, ids.user, ids.game, 'auto').revision).toBe(1);
});

it('retains stale saves as conflicts and preserves the live web head and its existing lease', () => {
  const { deps, ingest, save } = fixture();
  expect(ingest([save(1, 0)]).results[0]).toMatchObject({ status: 'save_applied', revision: 1 });
  const stale = save(2, 0);
  expect(ingest([stale]).results[0]).toMatchObject({ status: 'save_conflict', headRevision: 1 });
  const next = new Date(syncAt.getTime() + 1);
  const browser = { userId: ids.user, gameId: ids.game, deviceId: 'browser', tabId: 'browser-tab' };
  expect(acquirePlayLease(deps.sqlite, browser, { now: next })).toHaveProperty('expiresAt');
  expect(ingest([save(3, 1)], { now: next }).results[0]).toMatchObject({ status: 'save_conflict', headRevision: 1 });
  expect(deps.db.select().from(schema.saveImports).orderBy(asc(schema.saveImports.clientSeq)).all()).toMatchObject([
    { clientSeq: 2, reason: 'stale_base' },
    { clientSeq: 3, reason: 'lease_held' },
  ]);
  const head = getSaveRevision(deps.sqlite, ids.user, ids.game, 'auto');
  expect(head.revision).toBe(1);
  expect(JSON.parse(gunzipSync(head.payload).toString('utf8'))).toEqual({ saveSchemaVersion: 1, data: { level: 1 } });
  expect(ingest([stale], { now: next }).results[0]).toMatchObject({ status: 'duplicate' });
});

it('remembers superseded saves and picks the newest eligible signed save for a slot', () => {
  const { deps, ingest, save } = fixture();
  const old = save(1, 0);
  const best = save(2, 0);
  const edited = { ...save(3, 0), data: { changed: true } };
  expect(ingest([best, edited, old]).results).toEqual([
    { id: best.id, status: 'save_applied', revision: 1 },
    { id: edited.id, status: 'rejected', reason: 'bad_signature' },
    { id: old.id, status: 'duplicate', reason: 'superseded' },
  ]);
  expect(ingest([old]).results).toEqual([{ id: old.id, status: 'duplicate' }]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toHaveLength(2);
});

it('rejects a nonfinite nested save value while completing the other input records', () => {
  const { deps, ingest, save, score } = fixture();
  const invalid = { ...save(2, 0), data: { nested: [Number.POSITIVE_INFINITY] } };
  const first = score(1);
  expect(parseDeviceRecord(invalid).status).toBe('invalid');
  expect(ingest([invalid, first]).results).toMatchObject([
    { id: invalid.id, status: 'rejected', reason: 'invalid' },
    { id: first.id, status: 'accepted' },
  ]);
  expect(deps.db.select().from(schema.saveRevisions).all()).toEqual([]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toMatchObject([{ clientSeq: 1 }]);
});

it('keeps score flags, denies unplayable and untested records, and rejects a save reusing a score sequence', () => {
  const { deps, ingest, save, score } = fixture();
  const clean = score(1);
  const tooFast = score(2, { prev: chainHash(clean), board: 'time', value: 10 });
  expect(ingest([clean, tooFast, score(3, { game: otherGame }), score(4, { build: 'missing' })]).results).toMatchObject(
    [
      { status: 'accepted' },
      { status: 'flagged', flags: ['too_fast'] },
      { status: 'rejected', reason: 'game_not_playable' },
      { status: 'rejected', reason: 'unknown_build' },
    ],
  );
  expect(ingest([save(1, 0)]).results[0]).toMatchObject({ status: 'rejected', reason: 'seq_reused' });
  expect(deps.db.select().from(schema.saveRevisions).all()).toEqual([]);
});

it('rolls back preview and unexpected write failure across the batch', () => {
  const { deps, device, header, ingest, score, save } = fixture();
  const future = { v: 2, type: 'score' };
  const records = [score(1), save(2, 0), future];
  const preview = ingest(records, { dryRun: true, header: header({ runtime: 'fixture/preview' }) });
  expect(preview).toMatchObject({
    batchId: null,
    syncedThrough: 2,
    results: [{ status: 'accepted' }, { status: 'save_applied' }, { status: 'unsupported' }],
  });
  deps.sqlite.exec(`CREATE TRIGGER fixture_failure BEFORE INSERT ON save_revisions
    BEGIN SELECT RAISE(ABORT, 'fixture save failure'); END`);
  expect(() => ingest(records)).toThrow('fixture save failure');
  for (const table of [
    'game_scores',
    'save_revisions',
    'save_imports',
    'device_profiles',
    'device_sync_batches',
    'device_unsupported_records',
    'device_record_receipts',
    'play_leases',
  ]) {
    expect(deps.sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 });
  }
  expect(deps.sqlite.prepare('SELECT runtime FROM devices WHERE id = ?').get(device.id)).toEqual({ runtime: null });
});
