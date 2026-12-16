import { randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { IMPORTED_SAVE_MAX_BYTES, packImportedSave } from '@ogm/contracts';
import { expect, it } from 'vitest';
import { createApp } from '../src/app/app.js';
import { encodeImportedGzip } from '../src/saves/imported-gzip.js';
import savesRoutes, { prefix as savesPrefix } from '../src/saves/routes.js';
import { asUser } from './helpers.js';
import { base, gameDeps, ids, jsonHeaders, lease, saveHeaders, setup } from './saves-routes.fixture.js';

it('rejects the reserved imported-save marker on a legacy upload', async () => {
  const app = createApp(gameDeps()).route(savesPrefix, savesRoutes);
  await lease(app);
  const legacySave = await encodeImportedGzip(Buffer.from(JSON.stringify({ saveSchemaVersion: 3, data: {} })));
  const response = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: saveHeaders(1, 0),
    body: legacySave,
  });
  expect(response.status).toBe(422);
  expect((await app.request(`${base}/auto`, { headers: asUser(ids.user) })).status).toBe(404);
});

it('round-trips an incompressible imported save near the supported decoded limit', async () => {
  const { app } = await setup();
  await lease(app);
  const bundle = await packImportedSave({
    saveSchemaVersion: 3,
    compatibility: {
      upstream: 'u1',
      engine: 'e1',
      game: 'g1',
      mods: [],
      shim: 's1',
      format: 'f1',
      namespace: 'main',
    },
    files: [{ path: 'world', bytes: new Uint8Array(randomBytes(IMPORTED_SAVE_MAX_BYTES - 4096)) }],
  });
  const created = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: { ...saveHeaders(1, 0), 'x-save-format': 'ogm-imported-v1' },
    body: gzipSync(bundle),
  });
  expect(created.status).toBe(200);
  const loaded = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
  const compressed = Buffer.from(await loaded.arrayBuffer());
  expect(compressed[3]! & 4).toBe(4); // FEXTRA
  expect(compressed.readUInt16LE(10)).toBe(6); // Identifier, length, and two data bytes
  expect(compressed.toString('ascii', 12, 14)).toBe('OG');
  expect(compressed.readUInt16LE(14)).toBe(2);
  expect(compressed.toString('ascii', 16, 18)).toBe('M1');
  expect(Buffer.compare(gunzipSync(compressed), Buffer.from(bundle))).toBe(0);
});

it('stores a validated binary bundle beyond the JSON save limit and rejects corruption', async () => {
  const { app } = await setup();
  await lease(app);
  const bundle = await packImportedSave({
    saveSchemaVersion: 3,
    compatibility: {
      upstream: 'u1',
      engine: 'e1',
      game: 'g1',
      mods: [],
      shim: 's1',
      format: 'f1',
      namespace: 'main',
    },
    files: [{ path: 'world/state.bin', bytes: new Uint8Array(randomBytes(600 * 1024)) }],
  });
  const headers = { ...saveHeaders(1, 0), 'x-save-format': 'ogm-imported-v1' };
  const created = await app.request(`${base}/auto`, { method: 'PUT', headers, body: gzipSync(bundle) });
  expect(created.status).toBe(200);
  const loaded = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
  expect(loaded.headers.get('x-save-format')).toBe('ogm-imported-v1');
  expect(new Uint8Array(gunzipSync(Buffer.from(await loaded.arrayBuffer())))).toEqual(bundle);
  bundle[bundle.length - 1] ^= 1;
  const corrupted = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: { ...headers, 'if-match': '1', 'idempotency-key': `${ids.device}:2` },
    body: gzipSync(bundle),
  });
  expect(corrupted.status).toBe(422);
});

it('keeps a different imported namespace as a conflict unless an explicit migration preserves the old revision', async () => {
  const { app } = await setup();
  await lease(app);
  const make = async (namespace: string) =>
    gzipSync(
      await packImportedSave({
        saveSchemaVersion: 3,
        compatibility: { upstream: 'u1', engine: 'e1', game: 'g1', mods: [], shim: 's1', format: 'f1', namespace },
        files: [{ path: 'world', bytes: new Uint8Array([1, 2, 3]) }],
      }),
    );
  const headers = { ...saveHeaders(1, 0), 'x-save-format': 'ogm-imported-v1' };
  expect((await app.request(`${base}/auto`, { method: 'PUT', headers, body: await make('main') })).status).toBe(200);
  const next = { ...headers, 'if-match': '1', 'idempotency-key': `${ids.device}:2` };
  const conflict = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: next,
    body: await make('experiment'),
  });
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toMatchObject({ headRevision: 1 });
  const migrated = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: { ...next, 'x-save-reason': 'migration', 'x-save-migrated-from': '1' },
    body: await make('experiment'),
  });
  expect(migrated.status).toBe(200);
  expect((await app.request(`${base}/auto?revision=1`, { headers: asUser(ids.user) })).status).toBe(200);
  const replay = await app.request(`${base}/auto`, { method: 'PUT', headers, body: await make('main') });
  expect(await replay.json()).toEqual({ revision: 1 });
  expect(
    (await app.request(`${base}/auto`, { headers: { ...asUser(ids.user), 'x-save-branch': ids.branch } })).status,
  ).toBe(200);
  const wrongBranch = await app.request(`${base}/auto`, {
    headers: { ...asUser(ids.user), 'x-save-branch': 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' },
  });
  expect(wrongBranch.status).toBe(409);
  expect(wrongBranch.headers.get('content-encoding')).toBeNull();
  expect(await wrongBranch.json()).toMatchObject({ error: 'save_branch_mismatch' });
});

it('shows incompatible retained saves in History on the selected branch', async () => {
  const { app } = await setup();
  await lease(app);
  const experiment = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  const revisions = [
    [ids.branch, 2],
    [experiment, 3],
    [ids.branch, 4],
    [ids.branch, 3],
    [experiment, 3],
  ] as const;
  for (const [index, [branch, schemaVersion]] of revisions.entries()) {
    const revision = index + 1;
    const body = gzipSync(
      await packImportedSave({
        saveSchemaVersion: schemaVersion,
        compatibility: {
          upstream: 'u1',
          engine: 'e1',
          game: 'g1',
          mods: [],
          shim: 's1',
          format: 'f1',
          namespace: 'main',
        },
        files: [{ path: 'world', bytes: new Uint8Array([revision]) }],
      }),
    );
    const response = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: {
        ...saveHeaders(revision, index),
        'x-save-branch': branch,
        'x-save-format': 'ogm-imported-v1',
        'x-save-schema': String(schemaVersion),
        ...(index === 0 ? {} : { 'x-save-reason': 'migration', 'x-save-migrated-from': String(index) }),
      },
      body,
    });
    expect(response.status).toBe(200);
  }

  const historyPath = `${base}?historyFor=auto&schema=3&migratesFrom=2`;
  const history = await app.request(historyPath, { headers: { ...asUser(ids.user), 'x-save-branch': ids.branch } });
  expect(history.status).toBe(200);
  expect(await history.json()).toMatchObject({
    slots: [
      {
        headRevision: 4,
        status: 'ok',
        earlierRevisions: [
          { revision: 3, status: 'incompatible_after_rollback' },
          { revision: 1, status: 'needs_migration' },
        ],
      },
    ],
  });
  const globalList = await app.request(historyPath, { headers: asUser(ids.user) });
  expect(await globalList.json()).toMatchObject({
    slots: [{ headRevision: 5, earlierRevisions: [{ revision: 4 }, { revision: 2 }, { revision: 1 }] }],
  });
});

it('rejects a queued save bound to a different signed-in account', async () => {
  const { app } = await setup();
  await lease(app);
  const response = await app.request(`${base}/auto`, {
    method: 'PUT',
    headers: { ...saveHeaders(1, 0), 'x-save-user': 'u_other' },
    body: new Uint8Array([1, 2, 3]),
  });
  expect(response.status).toBe(403);
  const wrongAccount = { ...jsonHeaders, 'x-save-user': 'u_other' };
  expect(
    (
      await app.request(`${base}/lease`, {
        method: 'POST',
        headers: wrongAccount,
        body: JSON.stringify({ deviceId: ids.device, tabId: ids.tab }),
      })
    ).status,
  ).toBe(403);
  expect((await app.request(base, { headers: wrongAccount })).status).toBe(403);
  expect((await (await app.request(base, { headers: asUser(ids.user) })).json()).slots).toEqual([]);
});
