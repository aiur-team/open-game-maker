import { gunzipSync, gzipSync } from 'node:zlib';

import { savesImportsPath, savesPath, type ResolveSaveImportRequest } from '@ogm/contracts';
import { DeviceSyncResponseSchema } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { claimDevice, mintClaimToken } from '../src/devices/pairing.js';
import { revokeDevice } from '../src/devices/store.js';
import { getSaveRevision } from '../src/saves/store.js';
import { deviceSyncFixture, other, otherGame, owner } from './device-sync-fixture.js';
import { asUser, makeApp } from './helpers.js';
import { ids } from './release-fixtures.js';

const browser = { deviceId: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV', tabId: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV' };
const anotherBrowser = { ...browser, deviceId: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ' };
const saves = `/api/v1${savesPath(ids.game)}`;
const imports = `/api/v1${savesImportsPath(ids.game)}`;

async function fixture() {
  const { deps, device, header, save, credential } = deviceSyncFixture();
  const { app } = await makeApp(deps);
  const user = asUser(owner.userId);
  const jsonPost = (path: string, data: unknown, headers = user) =>
    app.request(path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
  const putWebSave = (revision: number) =>
    app.request(`${saves}/1`, {
      method: 'PUT',
      headers: {
        ...user,
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
        'if-match': String(revision - 1),
        'idempotency-key': `${browser.deviceId}:${revision}`,
        'x-save-schema': '1',
        'x-save-branch': ids.main,
        'x-save-build': ids.build,
        'x-save-reason': 'interval',
      },
      body: new Uint8Array(gzipSync(JSON.stringify({ saveSchemaVersion: 1, data: { level: revision } }))),
    });
  const upload = async (sequence = 9) => {
    const record = save(sequence, 0, { slot: '1' });
    const response = await jsonPost(
      '/api/v1/devices/me/sync',
      { header: header(), records: [record] },
      {
        authorization: `Bearer ${credential.deviceToken}`,
      },
    );
    expect(response.status).toBe(200);
    const [result] = DeviceSyncResponseSchema.parse(await response.json()).results;
    if (result?.status !== 'save_conflict') throw new Error(`Expected a pending save, received ${result?.status}`);
    return result.importId;
  };
  const findImport = (id: string) =>
    deps.db.select().from(schema.saveImports).where(eq(schema.saveImports.id, id)).get();
  const lease = (session = browser) => jsonPost(`${saves}/lease`, session);
  const list = (headers = user) => app.request(imports, { headers });
  const resolve = (request: ResolveSaveImportRequest) => jsonPost(imports, request);
  const head = (revision?: number) => getSaveRevision(deps.sqlite, owner.userId, ids.game, '1', revision);
  return { app, deps, device, findImport, head, lease, list, putWebSave, resolve, upload };
}

it('uses a signed handheld copy under the active browser lease and appends to the latest slot revision once', async () => {
  const { app, device, findImport, head, lease, list, putWebSave, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  expect((await putWebSave(1)).status).toBe(200);
  const id = await upload();
  expect((await putWebSave(2)).status).toBe(200);
  const imported = findImport(id);
  const response = await list();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    imports: [{ id, deviceName: device.name, savedAt: imported?.createdAt, slotId: '1', schema: 1 }],
  });

  const request = { id, action: 'use', ...browser } as const;
  const replies = await Promise.all([resolve(request), resolve(request)]);
  expect(replies.map(({ status }) => status)).toEqual([204, 204]);
  expect(head(2)).toMatchObject({ revision: 2, deviceId: browser.deviceId });
  expect(head()).toMatchObject({
    revision: 3,
    deviceId: device.id,
    clientSeq: 9,
    branchId: ids.main,
    buildId: ids.build,
  });
  const loaded = await app.request(`${saves}/1`, { headers: asUser(owner.userId) });
  expect(loaded.headers.get('x-save-revision')).toBe('3');
  expect(JSON.parse(gunzipSync(await loaded.bytes()).toString('utf8'))).toEqual({
    saveSchemaVersion: 1,
    data: { level: 9 },
  });
  expect(findImport(id)).toMatchObject({ status: 'applied', resolvedAt: expect.any(String) });
  expect(await (await list()).json()).toEqual({ imports: [] });
  expect((await resolve({ id, action: 'dismiss' })).status).toBe(409);
});

it('creates the first slot revision when the browser accepts a copy held by its lease', async () => {
  const { findImport, head, lease, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  const id = await upload();
  expect(findImport(id)?.reason).toBe('lease_held');
  expect((await resolve({ id, action: 'use', ...browser })).status).toBe(204);
  expect(head().revision).toBe(1);
});

it('dismisses and keeps the import without altering the slot or needing the active lease', async () => {
  const { findImport, head, lease, list, putWebSave, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  expect((await putWebSave(1)).status).toBe(200);
  const id = await upload();
  expect((await resolve({ id, action: 'use', ...anotherBrowser })).status).toBe(423);
  expect(findImport(id)).toMatchObject({ status: 'pending', resolvedAt: null });

  expect((await resolve({ id, action: 'dismiss' })).status).toBe(204);
  expect((await resolve({ id, action: 'dismiss' })).status).toBe(204);
  expect((await resolve({ id, action: 'use', ...browser })).status).toBe(409);
  expect(findImport(id)).toMatchObject({ status: 'dismissed', resolvedAt: expect.any(String) });
  expect(await (await list()).json()).toEqual({ imports: [] });
  expect(head().revision).toBe(1);
});

it('limits listing and mutations to the signed-in owner of the import in the requested game', async () => {
  const { deps, findImport, lease, list, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  const id = await upload();
  const imported = findImport(id)!;
  const differentUser = 'imp_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const differentGame = 'imp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
  deps.db
    .insert(schema.saveImports)
    .values([
      { ...imported, id: differentUser, userId: other.userId, clientSeq: 10 },
      { ...imported, id: differentGame, gameId: otherGame, clientSeq: 11 },
    ])
    .run();
  expect((await list({})).status).toBe(401);
  expect(await (await list()).json()).toEqual({ imports: [expect.objectContaining({ id })] });
  expect((await resolve({ id: differentUser, action: 'use', ...browser })).status).toBe(404);
  expect((await resolve({ id: differentGame, action: 'dismiss' })).status).toBe(404);
  expect(findImport(differentUser)?.status).toBe('pending');
  expect(findImport(differentGame)?.status).toBe('pending');
});

it('keeps pending copies private when their source device is paired to a new account', async () => {
  const { deps, device, head, lease, list, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  const id = await upload();

  expect(revokeDevice(deps.db, owner.userId, device.id)).toBe(true);
  const { claimToken } = mintClaimToken(deps, { userId: other.userId, gameIds: [otherGame] });
  claimDevice(deps, {
    claimToken,
    deviceId: device.id,
    publicKey: device.publicKey,
    kind: 'miyoo',
    name: 'New owner’s handheld',
  });

  expect(await (await list()).json()).toEqual({ imports: [expect.objectContaining({ id, deviceName: 'Handheld' })] });
  expect((await resolve({ id, action: 'use', ...browser })).status).toBe(204);
  expect(head()).toMatchObject({ revision: 1, deviceId: device.id });
});

it('rolls back the new revision when applying cannot update the import row', async () => {
  const { deps, findImport, head, lease, list, putWebSave, resolve, upload } = await fixture();
  expect((await lease()).status).toBe(200);
  expect((await putWebSave(1)).status).toBe(200);
  const id = await upload();
  deps.sqlite.exec(`CREATE TRIGGER fixture_import_failure BEFORE UPDATE ON save_imports
    BEGIN SELECT RAISE(ABORT, 'fixture import failure'); END`);
  expect((await resolve({ id, action: 'use', ...browser })).status).toBe(500);
  expect(findImport(id)).toMatchObject({ status: 'pending', resolvedAt: null });
  expect(await (await list()).json()).toEqual({ imports: [expect.objectContaining({ id })] });
  expect(head().revision).toBe(1);
});
