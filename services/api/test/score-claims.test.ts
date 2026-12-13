import { parseOgmsync, writeOgmsync } from '@gm/device-sync';
import { encodeScoreClaim } from '@gm/device-sync/qr';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { ingestDeviceRecords } from '../src/devices/ingest.js';
import { findDevice, revokeDevice } from '../src/devices/store.js';
import { deviceSyncFixture, other, owner } from './device-sync-fixture.js';
import { asUser, makeApp } from './helpers.js';
import { ids } from './release-fixtures.js';

async function fixture() {
  const devices = deviceSyncFixture();
  const { app } = await makeApp(devices.deps);
  const post = (
    body: unknown,
    headers: Record<string, string> = asUser(owner.userId),
    contentType = 'application/json',
  ) =>
    app.request('/api/v1/me/score-claims', {
      method: 'POST',
      headers: { 'content-type': contentType, ...headers },
      body: JSON.stringify(body),
    });
  return { ...devices, post };
}

it('previews a signed score without writes, then claims it once across simultaneous claims and file import', async () => {
  const { deps, store, device, header, post } = await fixture();
  const score = store.appendScore({
    gameId: ids.game,
    build: ids.build,
    profileId: store.profiles()[0]!.profileId,
    board: 'high',
    value: 48_210,
    player: 'Mia',
    run: { durationMs: 5031 },
  });
  const payload = encodeScoreClaim(score);
  const preview = await post({ payload, preview: true });
  expect(preview.status).toBe(200);
  expect(preview.headers.get('cache-control')).toBe('no-store');
  expect(await preview.json()).toMatchObject({
    results: [{ id: score.id, status: 'accepted' }],
    device: { known: true, name: 'Fixture handheld' },
    score: { gameId: ids.game, boardKey: 'high', value: 48_210, playerName: 'Mia', at: score.at },
  });
  expect(deps.db.select().from(schema.gameScores).all()).toEqual([]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toEqual([]);
  expect(deps.db.select().from(schema.deviceSyncBatches).all()).toEqual([]);
  expect(deps.db.select().from(schema.deviceProfiles).all()).toEqual([]);

  const claims = await Promise.all([post({ payload }), post({ payload })]);
  expect(claims.map(({ status }) => status)).toEqual([200, 200]);
  const outcomes = await Promise.all(claims.map((claim) => claim.json()));
  expect(outcomes.flatMap(({ results }) => results.map(({ status }: { status: string }) => status)).sort()).toEqual([
    'accepted',
    'duplicate',
  ]);
  expect(findDevice(deps.db, device.id)?.runtime).toBe(device.runtime);

  const emptyWifi = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'wifi',
    header: header(),
    records: [],
  });
  expect(emptyWifi.syncedThrough).toBe(0);

  const file = parseOgmsync(writeOgmsync(store));
  expect(file.invalid).toEqual([]);
  expect(file.records).toEqual([score]);
  const imported = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'file',
    header: file.header!,
    records: file.records,
  });
  expect(imported.results).toEqual([{ id: score.id, status: 'duplicate' }]);
  expect(deps.db.select().from(schema.gameScores).all()).toMatchObject([
    { id: score.id, source: 'qr', signature: 'valid', value: score.value },
  ]);
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toHaveLength(1);
});

it('rejects unauthorized and tampered claims before they can occupy a record receipt', async () => {
  const { deps, device, credential, score, post } = await fixture();
  const record = score(1);
  const payload = encodeScoreClaim(record);
  expect((await post({ payload }, {})).status).toBe(401);
  expect((await post({ payload }, asUser(other.userId))).status).toBe(404);
  expect((await post({ payload }, { authorization: `Bearer ${credential.deviceToken}` })).status).toBe(403);
  expect((await post({ payload }, asUser(owner.userId), 'text/plain')).status).toBe(415);
  expect((await post({ payload: 'not.a.qr' })).status).toBe(400);
  expect((await post({ payload: 'A'.repeat(2048) })).status).toBe(413);
  const tampered = await post({ payload: encodeScoreClaim({ ...record, value: record.value + 1 }) });
  expect(tampered.status).toBe(422);
  expect(await tampered.json()).toEqual({ error: 'bad_signature' });
  expect(deps.db.select().from(schema.deviceRecordReceipts).all()).toEqual([]);

  expect(await (await post({ payload })).json()).toMatchObject({ results: [{ id: record.id, status: 'accepted' }] });
  expect(revokeDevice(deps.db, owner.userId, device.id)).toBe(true);
  expect((await post({ payload })).status).toBe(404);
  expect(deps.db.select().from(schema.gameScores).all()).toHaveLength(1);
});

it('accepts the first score in a file after the second score was claimed by QR', async () => {
  const { deps, store, device, post } = await fixture();
  const scope = { gameId: ids.game, build: ids.build, profileId: store.profiles()[0]!.profileId, board: 'high' };
  const first = store.appendScore({ ...scope, value: 1_000 });
  const best = store.appendScore({ ...scope, value: 2_000 });
  const claim = await post({ payload: encodeScoreClaim(best) });
  expect(await claim.json()).toMatchObject({ results: [{ id: best.id, status: 'accepted' }] });

  const file = parseOgmsync(writeOgmsync(store));
  const imported = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'file',
    header: file.header!,
    records: file.records,
  });
  expect(imported.results).toEqual([
    { id: first.id, status: 'accepted', flags: [] },
    { id: best.id, status: 'duplicate' },
  ]);
});

it('does not use a newer QR score to judge the plausibility of an older file score', async () => {
  const { deps, store, device, post } = await fixture();
  const scope = { gameId: ids.game, build: ids.build, board: 'high' };
  const first = store.appendScore({ ...scope, profileId: store.profiles()[0]!.profileId, value: 2_000 });
  const second = store.appendScore({ ...scope, profileId: store.addProfile('Mia').profileId, value: 100 });

  const claim = await post({ payload: encodeScoreClaim(second) });
  expect(await claim.json()).toMatchObject({ results: [{ id: second.id, status: 'accepted' }] });

  const file = parseOgmsync(writeOgmsync(store));
  const imported = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'file',
    header: file.header!,
    records: file.records,
  });
  expect(imported.results).toEqual([
    { id: first.id, status: 'accepted', flags: [] },
    { id: second.id, status: 'duplicate' },
  ]);
});

it('claims successive bests by QR even when a score in between has yet to sync', async () => {
  const { deps, store, device, post } = await fixture();
  const scope = { gameId: ids.game, build: ids.build, profileId: store.profiles()[0]!.profileId, board: 'high' };
  const first = store.appendScore({ ...scope, value: 1_000 });
  const middle = store.appendScore({ ...scope, value: 900 });
  const best = store.appendScore({ ...scope, value: 2_000 });

  for (const score of [first, best]) {
    const claim = await post({ payload: encodeScoreClaim(score) });
    expect(await claim.json()).toMatchObject({ results: [{ id: score.id, status: 'accepted' }] });
  }

  const file = parseOgmsync(writeOgmsync(store));
  const imported = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'file',
    header: file.header!,
    records: file.records,
  });
  expect(imported.results).toEqual([
    { id: first.id, status: 'duplicate' },
    { id: middle.id, status: 'accepted', flags: [] },
    { id: best.id, status: 'duplicate' },
  ]);
});

it('does not use a sparse QR score as the missing predecessor of an imported delta', async () => {
  const { deps, store, device, post } = await fixture();
  const scope = { gameId: ids.game, build: ids.build, profileId: store.profiles()[0]!.profileId, board: 'high' };
  const first = store.appendScore({ ...scope, value: 1_000 });
  const middle = store.appendScore({ ...scope, value: 900 });
  const best = store.appendScore({ ...scope, value: 2_000 });
  const claim = await post({ payload: encodeScoreClaim(first) });
  expect(await claim.json()).toMatchObject({ results: [{ id: first.id, status: 'accepted' }] });

  const file = parseOgmsync(writeOgmsync(store, { fromSeq: middle.seq }));
  expect(file.records).toEqual([best]);
  const imported = ingestDeviceRecords(deps, {
    device,
    accountUserId: owner.userId,
    source: 'file',
    header: file.header!,
    records: file.records,
  });
  expect(imported.results).toEqual([{ id: best.id, status: 'accepted', flags: [] }]);
});
