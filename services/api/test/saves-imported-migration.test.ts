import { gzipSync } from 'node:zlib';
import { packImportedSave } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { asUser, installUsers } from './helpers.js';
import { base, ids, lease, saveHeaders, setup } from './saves-routes.fixture.js';

type App = Awaited<ReturnType<typeof setup>>['app'];

async function bundle(namespace: string): Promise<Buffer> {
  return gzipSync(
    await packImportedSave({
      saveSchemaVersion: 3,
      compatibility: { upstream: 'u1', engine: 'e1', game: 'g1', mods: [], shim: 's1', format: 'f1', namespace },
      files: [{ path: 'world', bytes: new Uint8Array([1, 2, 3]) }],
    }),
  );
}

async function put(
  app: App,
  slot: string,
  sequence: number,
  head: number,
  payload: Buffer,
  extra: Record<string, string> = {},
) {
  return app.request(`${base}/${slot}`, {
    method: 'PUT',
    headers: { ...saveHeaders(sequence, head), 'x-save-format': 'ogm-imported-v1', ...extra },
    body: payload,
  });
}

const migration = (source: number) => ({
  'x-save-reason': 'migration',
  'x-save-migrated-from': String(source),
});

it('migrates an explicitly selected old revision against the current head and retains its source', async () => {
  const { app } = await setup();
  await lease(app);
  const original = await bundle('original');
  const migrated = await bundle('new');
  for (let revision = 1; revision <= 5; revision += 1) {
    expect((await put(app, 'auto', revision, revision - 1, original)).status).toBe(200);
  }

  const result = await put(app, 'auto', 6, 5, migrated, migration(1));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ revision: 6 });
  const head = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
  expect(head.headers.get('x-save-migrated-from')).toBe('1');
  for (let revision = 7; revision <= 11; revision += 1) {
    expect((await put(app, 'auto', revision, revision - 1, migrated)).status).toBe(200);
  }
  const source = await app.request(`${base}/auto?revision=1`, { headers: asUser(ids.user) });
  expect(source.status).toBe(200);
  expect(source.headers.get('x-save-revision')).toBe('1');
});

it('rejects a missing source even when a revision with that number exists in another slot', async () => {
  const { app } = await setup();
  await lease(app);
  const original = await bundle('original');
  expect((await put(app, 'auto', 1, 0, original)).status).toBe(200);
  for (let revision = 1; revision <= 3; revision += 1) {
    expect((await put(app, '1', revision + 1, revision - 1, original)).status).toBe(200);
  }
  const next = await bundle('new');
  for (const source of [0, 3, 999]) {
    expect((await put(app, 'auto', source + 10, 1, next, migration(source))).status).toBe(422);
  }
  const head = await app.request(`${base}/auto`, { headers: asUser(ids.user) });
  expect(head.headers.get('x-save-revision')).toBe('1');
});

it('rejects a source belonging to another account', async () => {
  const { app, deps } = await setup();
  const otherUser = 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ';
  installUsers(deps, [
    { kind: 'user', userId: otherUser, email: 'other@example.test', capability: 'player', platformRole: 'none' },
  ]);
  const original = await bundle('original');
  await lease(app);
  expect((await put(app, 'auto', 1, 0, original)).status).toBe(200);
  const otherHeaders = { ...asUser(otherUser), 'content-type': 'application/json' };
  expect(
    (
      await app.request(`${base}/lease`, {
        method: 'POST',
        headers: otherHeaders,
        body: JSON.stringify({ deviceId: ids.otherDevice, tabId: ids.tab }),
      })
    ).status,
  ).toBe(200);
  for (let revision = 1; revision <= 3; revision += 1) {
    expect(
      (
        await put(app, 'auto', revision, revision - 1, original, {
          ...asUser(otherUser),
          'idempotency-key': `${ids.otherDevice}:${revision}`,
        })
      ).status,
    ).toBe(200);
  }
  expect((await put(app, 'auto', 9, 1, await bundle('new'), migration(3))).status).toBe(422);
});

it('still rejects a stale head when the migration source exists', async () => {
  const { app } = await setup();
  await lease(app);
  const original = await bundle('original');
  for (let revision = 1; revision <= 5; revision += 1) {
    expect((await put(app, 'auto', revision, revision - 1, original)).status).toBe(200);
  }
  const result = await put(app, 'auto', 6, 4, await bundle('new'), migration(1));
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ headRevision: 5 });
  expect((await app.request(`${base}/auto`, { headers: asUser(ids.user) })).headers.get('x-save-revision')).toBe('5');
});

it('returns the original revision for a replayed migration after the head advances', async () => {
  const { app } = await setup();
  await lease(app);
  const original = await bundle('original');
  const next = await bundle('new');
  expect((await put(app, 'auto', 1, 0, original)).status).toBe(200);
  expect((await put(app, 'auto', 2, 1, next, migration(1))).status).toBe(200);
  expect((await put(app, 'auto', 3, 2, next)).status).toBe(200);
  const replay = await put(app, 'auto', 2, 1, next, migration(1));
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({ revision: 2 });
});
