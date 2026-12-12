import { canonicalize } from '@gm/device-sync/device';
import { DeviceSummarySchema, PairJsonSchema } from '@ogm/contracts/devices';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { findDevice } from '../src/devices/store.js';
import { makeDeviceImportFixture } from './device-import-fixture.js';
import { asUser } from './helpers.js';

const base = '/api/v1/me/device-imports';

function fixture() {
  const shared = makeDeviceImportFixture();
  const { app, authorization, header, card } = shared;
  const device = { deviceId: header.device, publicKey: header.publicKey, name: 'Miyoo Mini', kind: 'miyoo' };
  const post = (body = card, dryRun = true, headers: Record<string, string> = authorization) =>
    app.request(`${base}${dryRun ? '?dryRun=1' : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-ndjson', ...headers },
      body,
    });
  const link = (body: object = device, headers: Record<string, string> = authorization) =>
    app.request(`${base}/link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  return { ...shared, device, post, link };
}

async function expectError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
}

it('links the unknown fixture device and writes only after a mapped preview is confirmed', async () => {
  const { app, deps, device, owner, other, header, post, link, authorization } = fixture();
  const unknown = await post();
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toEqual({
    device: { deviceId: device.deviceId, publicKey: device.publicKey, known: false },
  });
  const linked = await link();
  expect(linked.status).toBe(200);
  expect(linked.headers.get('cache-control')).toBe('no-store');
  const payload = await linked.json();
  expect(DeviceSummarySchema.parse(payload.device)).toMatchObject({
    deviceId: device.deviceId,
    name: 'Miyoo Mini',
    pairedVia: 'file',
  });
  const { claimToken } = PairJsonSchema.parse(payload.pairJson);
  expect(findDevice(deps.db, device.deviceId)).toMatchObject({ userId: owner.userId, tokenHash: null });
  const claim = (deviceId: string) =>
    app.request('/api/v1/devices/pair/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...device, deviceId, runtime: header.runtime, claimToken }),
    });
  await expectError(await claim('dev_01JF0000000000000000000000'), 409, 'claim_token_bound');

  const preview = await post();
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({
    device: { deviceId: device.deviceId, known: true, name: 'Miyoo Mini' },
    profiles: [
      { name: 'Mia', mappedToMe: false },
      { name: 'Sam', mappedToMe: false },
    ],
    summary: {
      scores: 41,
      newScores: 41,
      flagged: 0,
      savesApplied: 0,
      saveConflicts: 4,
      newBests: [
        { game: 'Rocket Run', board: 'High score', player: 'Mia', value: 540 },
        { game: 'Crystal Caves', board: 'High score', player: 'Sam', value: 529 },
      ],
    },
  });
  expect(deps.db.select().from(schema.deviceProfiles).all()).toEqual([]);
  expect(deps.db.select().from(schema.gameScores).all()).toEqual([]);
  expect(deps.db.select().from(schema.saveImports).all()).toEqual([]);
  expect(deps.db.select().from(schema.deviceSyncBatches).all()).toEqual([]);

  const mia = header.profiles[0]!;
  const patch = (user: string) =>
    app.request(`/api/v1/me/devices/${device.deviceId}/profiles/${mia.profileId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...asUser(user) },
      body: JSON.stringify({ userId: user, name: mia.name }),
    });
  await expectError(await patch(other.userId), 404, 'device_profile_not_found');
  expect((await patch(owner.userId)).status).toBe(200);
  const mappedPreview = await post();
  expect(await mappedPreview.json()).toMatchObject({
    profiles: [
      { name: 'Mia', mappedToMe: true },
      { name: 'Sam', mappedToMe: false },
    ],
    summary: { newScores: 41, savesApplied: 1, saveConflicts: 3 },
    results: expect.arrayContaining([
      { id: `${device.deviceId}:42`, status: 'save_conflict', headRevision: 5, importId: expect.any(String) },
    ]),
  });
  expect(deps.db.select().from(schema.saveImports).all()).toEqual([]);

  const commit = await post(undefined, false);
  expect(commit.status).toBe(200);
  expect((await commit.json()).summary).toMatchObject({ newScores: 41, savesApplied: 1, saveConflicts: 3 });
  const scores = deps.db.select({ source: schema.gameScores.source }).from(schema.gameScores).all();
  expect(scores).toEqual(Array.from({ length: 41 }, () => ({ source: 'file' })));
  expect(deps.db.select().from(schema.saveImports).all()).toHaveLength(3);
  expect(deps.db.select().from(schema.deviceSyncBatches).all()).toMatchObject([{ source: 'file' }]);
  const repeat = await post();
  expect(await repeat.json()).toMatchObject({
    summary: { newScores: 0, duplicates: 45, savesApplied: 0, saveConflicts: 0, newBests: [] },
  });
  const renamed = await app.request(`/api/v1/me/devices/${device.deviceId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...authorization },
    body: JSON.stringify({ name: 'Mia’s Miyoo' }),
  });
  expect(renamed.status).toBe(200);
  const claimed = await claim(device.deviceId);
  expect(claimed.status).toBe(200);
  expect(findDevice(deps.db, device.deviceId)?.name).toBe('Mia’s Miyoo');
  const { deviceToken } = await claimed.json();
  await expectError(await post(undefined, true, { authorization: `Bearer ${deviceToken}` }), 403, 'forbidden');
  expect((await app.request(`${base}?dryRun=1`, { method: 'POST', headers: authorization })).status).toBe(415);
});

it('rejects nested private fields, preserves malformed line outcomes, and checks account and key', async () => {
  const { app, authorization, deps, device, header, other, owner, link, post, records } = fixture();
  await expectError(await post(undefined, true, {}), 401, 'unauthenticated');
  await expectError(await post(JSON.stringify({ ...header, seed: 'test-secret' })), 422, 'secret_in_upload');
  expect((await link()).status).toBe(200);

  const otherHeaders = asUser(other.userId);
  await expectError(await post(undefined, true, otherHeaders), 409, 'device_paired_elsewhere');
  await expectError(await link(device, otherHeaders), 409, 'device_paired_elsewhere');
  const wrongKey = Buffer.alloc(32, 7).toString('base64url');
  await expectError(await post(JSON.stringify({ ...header, publicKey: wrongKey })), 409, 'device_key_mismatch');
  await expectError(await link({ ...device, publicKey: wrongKey }), 409, 'device_key_mismatch');
  const healthy = canonicalize(records[0]);
  const line = JSON.stringify({ v: 2, type: 'score', data: [{ deviceToken: 'test-secret' }] });
  await expectError(await post(`${canonicalize(header)}\n${healthy}\n${line}`, false), 422, 'secret_in_upload');
  expect(deps.db.select().from(schema.gameScores).all()).toEqual([]);

  const malformed = await post(`${canonicalize(header)}\nno json\n${healthy}\n`);
  expect(await malformed.json()).toMatchObject({
    results: [{ status: 'rejected', reason: 'invalid_json' }, { status: 'accepted' }],
  });

  const devicePath = `/api/v1/me/devices/${device.deviceId}`;
  expect((await app.request(devicePath, { method: 'DELETE', headers: authorization })).status).toBe(204);
  await expectError(await post(undefined, true, otherHeaders), 409, 'device_paired_elsewhere');
  await expectError(await link(device, otherHeaders), 409, 'device_paired_elsewhere');
  expect(await (await post()).json()).toMatchObject({ device: { known: false } });
  expect((await link()).status).toBe(200);
  expect(findDevice(deps.db, device.deviceId)).toMatchObject({
    userId: owner.userId,
    revokedAt: null,
    tokenHash: null,
  });
});

it('previews and stores newer records once without interpreting their payloads', async () => {
  const { deps, header, link, post } = fixture();
  const newer = {
    v: 2,
    type: 'score',
    id: `${header.device}:46`,
    device: header.device,
    seq: 46,
    additionalField: ['future data'],
  };
  const body = `${canonicalize(header)}\n${canonicalize(newer)}\n`;
  const quarantined = () => deps.db.select().from(schema.deviceUnsupportedRecords).all();
  expect((await link()).status).toBe(200);

  const preview = await post(body);
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({
    summary: { newScores: 0, unsupported: 1 },
    results: [{ id: newer.id, status: 'unsupported' }],
  });
  expect(quarantined()).toEqual([]);

  const committed = await post(body, false);
  expect(committed.status).toBe(200);
  expect(await committed.json()).toMatchObject({ summary: { newScores: 0, unsupported: 1 } });
  expect(quarantined()).toMatchObject([{ id: newer.id, v: 2, rawJson: canonicalize(newer) }]);

  const repeat = await post(body);
  expect(repeat.status).toBe(200);
  expect(await repeat.json()).toMatchObject({ summary: { newScores: 0, unsupported: 0 } });
  expect(quarantined()).toHaveLength(1);
});

it('bounds the import body, rejects ambiguous preview requests and limits linking per user', async () => {
  const { app, authorization, post, link, device, other, card, header } = fixture();
  await expectError(
    await post(undefined, true, { ...authorization, 'content-length': String(8 * 1024 * 1024 + 1) }),
    413,
    'payload_too_large',
  );
  await expectError(await post(`${canonicalize(header)}\n${'x\n'.repeat(65_537)}`), 413, 'payload_too_large');
  const wrongPreviewFlag = await app.request(`${base}?dryRun=true`, {
    method: 'POST',
    headers: { ...authorization, 'content-type': 'application/x-ndjson' },
    body: card,
  });
  await expectError(wrongPreviewFlag, 400, 'invalid_request');
  for (let attempt = 0; attempt < 20; attempt += 1) expect((await link()).status).toBe(200);
  await expectError(await link(), 429, 'rate_limited');
  await expectError(await link(device, asUser(other.userId)), 409, 'device_paired_elsewhere');
});

it('reissues a pairing file only for its owner and expires outstanding files on removal', async () => {
  const { app, authorization, deps, device, header, link, other } = fixture();
  const { deviceId } = device;
  const claim = (claimToken: string) =>
    app.request('/api/v1/devices/pair/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...device, runtime: header.runtime, claimToken }),
    });
  await expectError(await link({ deviceId }), 404, 'device_not_found');
  expect((await link()).status).toBe(200);

  await expectError(await link({ deviceId }, asUser(other.userId)), 409, 'device_paired_elsewhere');
  const response = await link({ deviceId });
  expect(response.status).toBe(200);
  const { claimToken } = PairJsonSchema.parse((await response.json()).pairJson);
  expect(findDevice(deps.db, deviceId)?.tokenHash).toBeNull();

  expect(
    (await app.request(`/api/v1/me/devices/${deviceId}`, { method: 'DELETE', headers: authorization })).status,
  ).toBe(204);
  await expectError(await link({ deviceId }), 404, 'device_not_found');
  await expectError(await claim(claimToken), 410, 'claim_token_expired');
  expect(findDevice(deps.db, deviceId)?.tokenHash).toBeNull();

  const relink = await link();
  expect(relink.status).toBe(200);
  const replacement = PairJsonSchema.parse((await relink.json()).pairJson);
  expect((await claim(replacement.claimToken)).status).toBe(200);
});
