import { randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

import { IMPORTED_SAVE_MAX_BYTES, packImportedSave, savesPath } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { encodeImportedGzip } from '../src/saves/imported-gzip.js';
import savesRoutes, { prefix as savesPrefix } from '../src/saves/routes.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T16:00:00.000Z';
const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  device: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  otherDevice: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  tab: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
} as const;

const user: TestUser = {
  kind: 'user',
  userId: ids.user,
  email: 'player@example.test',
  platformRole: 'none',
  capability: 'player',
};

function gameDeps() {
  const deps = makeDeps();
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Save routes',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  return deps;
}

const setup = () => makeApp(gameDeps());
const jsonHeaders = { ...asUser(ids.user), 'content-type': 'application/json' };
const base = `/api/v1${savesPath(ids.game)}`;

async function lease(app: Awaited<ReturnType<typeof makeApp>>['app'], deviceId = ids.device, takeover = false) {
  return app.request(`${base}/lease`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ deviceId, tabId: ids.tab, takeover }),
  });
}

function saveHeaders(sequence: number, ifMatch: number, deviceId = ids.device): Record<string, string> {
  return {
    ...asUser(ids.user),
    'content-type': 'application/octet-stream',
    'content-encoding': 'gzip',
    'if-match': String(ifMatch),
    'idempotency-key': `${deviceId}:${sequence}`,
    'x-save-schema': '3',
    'x-save-branch': ids.branch,
    'x-save-build': ids.build,
    'x-save-reason': 'interval',
  };
}

describe('save routes', () => {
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

  it('writes, replays, reports stale heads, and streams an opaque revision', async () => {
    const { app, deps } = await setup();
    expect((await lease(app)).status).toBe(200);
    const payload = new TextEncoder().encode('gzip-json-payload');
    const created = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(42, 0),
      body: payload,
    });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ revision: 1 });

    const otherDevice = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 1, ids.otherDevice),
      body: payload,
    });
    expect(otherDevice.status).toBe(423);
    expect(await otherDevice.json()).toEqual({ heldBy: ids.device });

    const replayed = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(42, 0),
      body: payload,
    });
    expect(await replayed.json()).toEqual({ revision: 1 });
    expect(deps.sqlite.prepare('SELECT COUNT(*) AS count FROM save_revisions').get()).toEqual({ count: 1 });

    const stale = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(43, 0),
      body: payload,
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ headRevision: 1 });

    const loaded = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
    expect(loaded.status).toBe(200);
    expect(loaded.headers.get('x-save-revision')).toBe('1');
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(payload);
  });

  it('requires the play lease, enforces the compressed limit, and derives list status', async () => {
    const { app } = await setup();
    const noLease = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1]),
    });
    expect(noLease.status).toBe(423);
    expect(await noLease.json()).toEqual({ heldBy: null });

    await lease(app);
    const tooLarge = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array(513 * 1024),
    });
    expect(tooLarge.status).toBe(413);

    const created = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1, 2, 3]),
    });
    expect(created.status).toBe(200);
    const listed = await app.request(`${base}?schema=4&migratesFrom=3`, { headers: asUser(ids.user) });
    expect(await listed.json()).toEqual({
      slots: [expect.objectContaining({ slotId: 'auto', headRevision: 1, status: 'needs_migration' })],
    });
  });

  it('rejects integer headers outside the safe JavaScript range', async () => {
    const { app } = await setup();
    await lease(app);
    const response = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: { ...saveHeaders(1, 0), 'idempotency-key': `${ids.device}:9007199254740992` },
      body: new Uint8Array([1, 2, 3]),
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: 'invalid_save',
      details: { header: 'idempotency-key' },
    });
  });

  it('requires explicit lease takeover and returns the previous holder', async () => {
    const { app } = await setup();
    expect((await lease(app)).status).toBe(200);
    const heartbeat = await app.request(`${base}/lease/heartbeat`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ deviceId: ids.device, tabId: ids.tab }),
    });
    expect(heartbeat.status).toBe(200);
    const held = await lease(app, ids.otherDevice);
    expect(held.status).toBe(409);
    expect(await held.json()).toEqual({ heldBy: ids.device });
    const takeover = await lease(app, ids.otherDevice, true);
    expect(takeover.status).toBe(200);
    expect(await takeover.json()).toEqual({ expiresAt: expect.any(String), previousHolder: ids.device });
    const staleWrite = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(1, 0),
      body: new Uint8Array([1, 2, 3]),
    });
    expect(staleWrite.status).toBe(423);
    expect(await staleWrite.json()).toEqual({ heldBy: ids.otherDevice });
    const staleHeartbeat = await app.request(`${base}/lease/heartbeat`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ deviceId: ids.device, tabId: ids.tab }),
    });
    expect(staleHeartbeat.status).toBe(423);
    expect(await staleHeartbeat.json()).toEqual({ heldBy: ids.otherDevice });
  });

  it('keeps the pre-#281 /saves/:gameId path as an alias of the game-scoped saves', async () => {
    const { app } = await setup();
    const legacy = `/api/v1/saves/${ids.game}`;
    expect(base).toBe(`/api/v1/games/${ids.game}/saves`);
    expect((await lease(app)).status).toBe(200);
    const payload = new Uint8Array([7, 8, 9]);
    const written = await app.request(`${legacy}/1`, { method: 'PUT', headers: saveHeaders(1, 0), body: payload });
    expect(written.status).toBe(200);

    const loaded = await app.request(`${base}/1`, { headers: asUser(ids.user) });
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(payload);
    const listed = await app.request(`${legacy}?schema=3`, { headers: asUser(ids.user) });
    expect(await listed.json()).toEqual({ slots: [expect.objectContaining({ slotId: '1', headRevision: 1 })] });
  });
});
