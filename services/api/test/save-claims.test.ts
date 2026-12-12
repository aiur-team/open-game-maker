import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync, gunzipSync, gzipSync } from 'node:zlib';

import { b64uEncode, canonicalize } from '@gm/device-sync/device';
import { encodeSaveQrEnvelope, SAVE_QR_MAX_ENVELOPE_BYTES, SAVE_QR_MAX_INFLATED_BYTES } from '@gm/device-sync/save-qr';
import type { GameManifest } from '@ogm/contracts';
import type { SaveRecord } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { MemoryBaseDocSource } from '../src/design/base-doc.js';
import { ingestDeviceRecords } from '../src/devices/ingest.js';
import { revokeDevice } from '../src/devices/store.js';
import { releaseRuntimeFor } from '../src/releases/routes.js';
import { acquirePlayLease } from '../src/saves/lease.js';
import { getSaveRevision, putSaveRevision } from '../src/saves/store.js';
import { deviceSyncFixture, other, otherGame, owner } from './device-sync-fixture.js';
import { asUser, makeApp } from './helpers.js';
import { ids, insertBuild, publish } from './release-fixtures.js';

const path = '/api/v1/me/save-claims';
const blobsManifest = {
  id: 'blobs',
  sdk: '^1.0.0',
  title: 'Blobs VS Blocks',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 240 }, fit: 'responsive' },
  view: 'fixed',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: true,
  overrides: { aliases: {}, retired: [] },
} satisfies GameManifest;

function encode(record: SaveRecord): string {
  const envelope = encodeSaveQrEnvelope(record);
  if (!envelope) throw new Error('Test record does not fit QR');
  return b64uEncode(envelope);
}

function uncheckedEnvelope(record: unknown, level = 9): Buffer {
  return Buffer.concat([Buffer.from([1]), deflateRawSync(canonicalize(record), { level })]);
}

async function fixture() {
  const devices = deviceSyncFixture();
  const { deps, device, header, store } = devices;
  deps.config.artifactReleaseGate = true;
  deps.db
    .update(schema.games)
    .set({ slug: 'blobs', title: blobsManifest.title, githubPath: 'games/blobs', releaseState: 'released' })
    .where(eq(schema.games.id, ids.game))
    .run();
  const { source } = releaseRuntimeFor(deps);
  if (!(source instanceof MemoryBaseDocSource)) throw new Error('Expected fixture design source');
  insertBuild(deps, source, { id: ids.build2 });

  const writeManifest = (buildId: string, fields: Partial<GameManifest>) =>
    writeFileSync(
      join(buildDir(deps.config.gamesRoot, ids.game, buildId), 'manifest.json'),
      JSON.stringify({ ...blobsManifest, ...fields }),
    );
  writeManifest(ids.build, { saveSchema: 1 });
  writeManifest(ids.build2, { saveSchema: 1 });
  const { app } = await makeApp(deps);
  const sourcePublish = await publish(app, ids.build);
  expect(sourcePublish.status).toBe(201);
  const { id: sourceRelease } = (await sourcePublish.json()) as { id: string };
  const targetPublish = await publish(app, ids.build2);
  expect(targetPublish.status).toBe(201);
  const { id: targetRelease } = (await targetPublish.json()) as { id: string };

  const save = (seq: number, baseRevision: number, changes: Partial<SaveRecord> = {}) =>
    devices.save(seq, baseRevision, { release: sourceRelease, ...changes });
  const post = (body: unknown, headers: Record<string, string> = asUser(owner.userId), type = 'application/json') =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': type, ...headers },
      body: JSON.stringify(body),
    });
  const ingest = (source: 'wifi' | 'file', records: SaveRecord[]) =>
    ingestDeviceRecords(deps, { device, accountUserId: owner.userId, source, header: header(), records });
  const mapProfile = () =>
    deps.db
      .insert(schema.deviceProfiles)
      .values({
        deviceId: device.id,
        ...store.profiles()[0]!,
        userId: owner.userId,
        createdAt: new Date().toISOString(),
      })
      .run();

  const state = () =>
    Object.fromEntries(
      [
        'device_record_receipts',
        'device_sync_batches',
        'device_profiles',
        'device_unsupported_records',
        'play_leases',
        'save_imports',
        'save_revisions',
        'save_slots',
      ].map((table) => [table, deps.sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get()]),
    );
  const head = () => getSaveRevision(deps.sqlite, owner.userId, ids.game, 'auto');
  const writeWebRevision = (revision: number) => {
    const now = new Date(Date.now() - 1000);
    acquirePlayLease(
      deps.sqlite,
      { userId: owner.userId, gameId: ids.game, deviceId: 'web', tabId: 'web-tab' },
      { now, ttlMs: 1 },
    );
    putSaveRevision(deps.sqlite, {
      userId: owner.userId,
      gameId: ids.game,
      slotId: 'auto',
      ifMatch: revision - 1,
      branchId: ids.main,
      buildId: ids.build2,
      releaseId: targetRelease,
      deviceId: 'web',
      clientSeq: revision,
      reason: 'pause',
      saveSchemaVersion: 1,
      payload: gzipSync(JSON.stringify({ saveSchemaVersion: 1, data: { level: revision } })),
      now,
    });
  };
  return {
    ...devices,
    app,
    head,
    ingest,
    mapProfile,
    post,
    save,
    state,
    targetRelease,
    writeManifest,
    writeWebRevision,
  };
}

it('previews without writes and applies only one revision across simultaneous and repeated claims', async () => {
  const { deps, head, ingest, mapProfile, post, save, state } = await fixture();
  mapProfile();
  const marker = 'private Blobs save fixture';
  const record = save(7, 0, { data: { progress: marker } });
  const payload = encode(record);
  const before = state();

  const preview = await post({ payload, preview: true });
  expect(preview.status).toBe(200);
  expect(preview.headers.get('cache-control')).toBe('no-store');
  const previewBody = await preview.text();
  expect(JSON.parse(previewBody)).toMatchObject({ status: 'applied' });
  expect(previewBody).not.toContain(marker);
  expect(previewBody).not.toContain(payload);
  expect(state()).toEqual(before);

  const claims = await Promise.all([post({ payload }), post({ payload })]);
  expect(claims.map(({ status }) => status)).toEqual([200, 200]);
  expect(claims.every((response) => response.headers.get('cache-control') === 'no-store')).toBe(true);
  const outcomes = await Promise.all(claims.map((claim) => claim.json()));
  expect(outcomes.map(({ status }) => status).sort()).toEqual(['already_imported', 'applied']);
  expect(await (await post({ payload })).json()).toMatchObject({ status: 'already_imported' });
  expect(head()).toMatchObject({ revision: 1, buildId: ids.build, saveSchemaVersion: 1 });
  expect(JSON.parse(gunzipSync(head().payload).toString())).toEqual({ saveSchemaVersion: 1, data: record.data });
  expect(state()).toMatchObject({ device_record_receipts: 1, save_imports: 0, save_revisions: 1 });
  expect(deps.db.select().from(schema.deviceSyncBatches).all()).toEqual(
    expect.arrayContaining([expect.objectContaining({ source: 'qr' })]),
  );
  expect(ingest('wifi', []).syncedThrough).toBe(0);
  expect(ingest('file', [record]).results).toEqual([{ id: record.id, status: 'duplicate' }]);
  const afterImport = state();
  const changed = await post({ payload: encode(save(record.seq, 0, { data: { level: 99 } })) });
  expect(changed.status).toBe(409);
  expect(await changed.json()).toEqual({ error: 'seq_reused' });
  expect(state()).toEqual(afterImport);
  expect(JSON.stringify(deps.lines)).not.toContain(marker);
  expect(JSON.stringify(deps.lines)).not.toContain(payload);
});

it('keeps revision eight as head when a save previewed at revision seven is confirmed', async () => {
  const { deps, head, mapProfile, post, save, state, writeWebRevision } = await fixture();
  mapProfile();
  for (let revision = 1; revision <= 7; revision += 1) writeWebRevision(revision);
  const record = save(8, 7);
  const payload = encode(record);
  const preview = await post({ payload, preview: true });
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ status: 'applied' });
  expect(head().revision).toBe(7);

  writeWebRevision(8);
  const replies = await Promise.all([post({ payload }), post({ payload })]);
  expect(replies.map(({ status }) => status)).toEqual([200, 200]);
  const outcomes = await Promise.all(replies.map((response) => response.json()));
  const [pending] = deps.db.select().from(schema.saveImports).all();
  expect(pending).toMatchObject({ baseRevision: 7, headRevisionAtImport: 8, reason: 'stale_base', status: 'pending' });
  expect(outcomes.map(({ status }) => status).sort()).toEqual(['already_imported', 'pending']);
  expect(outcomes.map(({ importId }) => importId)).toEqual([pending?.id, pending?.id]);
  expect(head()).toMatchObject({ revision: 8, buildId: ids.build2, deviceId: 'web' });
  expect(state()).toMatchObject({ device_record_receipts: 1, save_imports: 1 });
});

it.each(['wifi', 'file'] as const)('returns the pending import already created over %s', async (source) => {
  const { deps, device, ingest, mapProfile, post, save, state } = await fixture();
  mapProfile();
  acquirePlayLease(deps.sqlite, { userId: owner.userId, gameId: ids.game, deviceId: 'web', tabId: 'web-tab' });
  const record = save(5, 0);
  const { results } = ingest(source, [record]);
  const importId = results[0]?.importId;
  expect(results).toMatchObject([{ status: 'save_conflict', importId: expect.any(String) }]);

  const claim = await post({ payload: encode(record) });
  expect(claim.status).toBe(200);
  expect(await claim.json()).toMatchObject({ status: 'already_imported', importId });
  expect(deps.db.select().from(schema.saveImports).all()).toMatchObject([{ id: importId, reason: 'lease_held' }]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toMatchObject([
    { deviceId: device.id, clientSeq: 5 },
  ]);
  expect(state()).toMatchObject({ save_imports: 1, save_revisions: 0, save_slots: 0 });
});

it.each(['lease_held', 'unmapped_profile'] as const)('keeps a pending copy for %s', async (reason) => {
  const { deps, mapProfile, post, save, state } = await fixture();
  if (reason === 'lease_held') {
    mapProfile();
    acquirePlayLease(deps.sqlite, { userId: owner.userId, gameId: ids.game, deviceId: 'web', tabId: 'web-tab' });
  }
  const payload = encode(save(1, 0));
  const before = state();
  const preview = await post({ payload, preview: true });
  expect(preview.status).toBe(200);
  const previewBody = await preview.json();
  expect(previewBody).toMatchObject({ status: 'pending' });
  expect(previewBody).not.toHaveProperty('importId');
  expect(state()).toEqual(before);

  const claim = await post({ payload });
  expect(claim.status).toBe(200);
  expect(await claim.json()).toMatchObject({ status: 'pending', importId: expect.any(String) });
  expect(deps.db.select().from(schema.saveImports).all()).toMatchObject([{ reason, status: 'pending' }]);
  expect(state()).toMatchObject({ save_imports: 1, save_revisions: 0, save_slots: 0 });
});

it('rejects invalid transport, signatures, identities, and builds without writing claim state', async () => {
  const { app, credential, deps, device, post, save, state, targetRelease } = await fixture();
  const record = save(1, 0);
  const payload = encode(record);
  const before = state();
  expect((await post({ payload }, {})).status).toBe(401);
  expect((await post({ payload }, asUser(other.userId))).status).toBe(404);
  expect((await post({ payload }, { authorization: `Bearer ${credential.deviceToken}` })).status).toBe(403);
  expect((await post({ payload }, asUser(owner.userId), 'text/plain')).status).toBe(415);
  expect((await post({ payload: 'invalid.payload' })).status).toBe(400);
  expect((await post({ payload: b64uEncode(Buffer.from([1, 0xff])) })).status).toBe(400);
  expect((await post({ payload: b64uEncode(uncheckedEnvelope({ ...record, extra: true })) })).status).toBe(400);
  const overInflated = uncheckedEnvelope(save(2, 0, { data: 'x'.repeat(SAVE_QR_MAX_INFLATED_BYTES + 1) }));
  expect(overInflated.byteLength).toBeLessThan(SAVE_QR_MAX_ENVELOPE_BYTES);
  expect((await post({ payload: b64uEncode(overInflated) })).status).toBe(400);
  const overCompressed = uncheckedEnvelope(save(2, 0, { data: 'x'.repeat(SAVE_QR_MAX_ENVELOPE_BYTES) }), 0);
  expect(overCompressed.byteLength).toBeGreaterThan(SAVE_QR_MAX_ENVELOPE_BYTES);
  expect((await post({ payload: b64uEncode(overCompressed) })).status).toBe(400);
  const streamedBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.alloc(16 * 1024));
      controller.close();
    },
  });
  const oversized = await app.request(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { ...asUser(owner.userId), 'content-type': 'application/json' },
      body: streamedBody,
      duplex: 'half',
    } as RequestInit),
  );
  expect(oversized.status).toBe(413);
  expect(oversized.headers.get('cache-control')).toBe('no-store');

  const invalidClaims = [
    { record: { ...record, data: { changed: true } }, status: 422, error: 'bad_signature' },
    { record: save(2, 0, { game: otherGame }), status: 404, error: 'game_not_playable' },
    { record: save(2, 0, { build: 'build_missing' }), status: 404, error: 'unknown_build' },
    { record: save(2, 0, { release: targetRelease }), status: 404, error: 'unknown_release' },
  ];
  for (const { record, status, error } of invalidClaims) {
    const response = await post({ payload: encode(record) });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(response.headers.get('cache-control')).toBe('no-store');
  }

  expect((await post({ payload, preview: true })).status).toBe(200);
  expect(revokeDevice(deps.db, owner.userId, device.id)).toBe(true);
  expect((await post({ payload })).status).toBe(404);
  expect(state()).toEqual(before);
});

it('requires explicit source schema metadata and rechecks the current web schema on confirm', async () => {
  const { deps, post, save, state, writeManifest } = await fixture();
  const before = state();
  const payload = encode(save(1, 0));
  expect((await post({ payload, preview: true })).status).toBe(200);
  writeManifest(ids.build2, { saveSchema: 2, migratesFrom: 1 });
  const incompatible = await post({ payload });
  expect(incompatible.status).toBe(422);
  expect(await incompatible.json()).toEqual({ error: 'incompatible_save_schema' });

  writeManifest(ids.build2, { saveSchema: 1 });
  writeManifest(ids.build, { saveSchema: 2 });
  const mismatched = await post({ payload });
  expect(mismatched.status).toBe(422);
  expect(await mismatched.json()).toEqual({ error: 'unsupported_save_schema' });

  deps.db.update(schema.builds).set({ saveSchemaVersion: 0 }).where(eq(schema.builds.id, ids.build)).run();
  writeManifest(ids.build, {});
  const missing = await post({ payload: encode(save(1, 0, { saveSchemaVersion: 0 })) });
  expect(missing.status).toBe(422);
  expect(await missing.json()).toEqual({ error: 'unsupported_save_schema' });

  writeManifest(ids.build, { saveSchema: 1 });
  unlinkSync(join(buildDir(deps.config.gamesRoot, ids.game, ids.build2), 'index.html'));
  const unavailable = await post({ payload });
  expect(unavailable.status).toBe(404);
  expect(await unavailable.json()).toEqual({ error: 'no_playable_build' });
  expect(state()).toEqual(before);
});

it('applies a numbered save only when the web build exposes manual slots', async () => {
  const { deps, mapProfile, post, save, state, writeManifest } = await fixture();
  mapProfile();
  const payload = encode(save(1, 0, { slot: '2' }));
  const before = state();
  const hiddenSlot = await post({ payload });
  expect(hiddenSlot.status).toBe(422);
  expect(await hiddenSlot.json()).toEqual({ error: 'incompatible_save_slot' });
  expect(state()).toEqual(before);

  writeManifest(ids.build2, { saveSchema: 1, manualSaveSlots: true });
  const claim = await post({ payload });
  expect(claim.status).toBe(200);
  expect(await claim.json()).toEqual({ status: 'applied' });
  expect(getSaveRevision(deps.sqlite, owner.userId, ids.game, '2').revision).toBe(1);
});
