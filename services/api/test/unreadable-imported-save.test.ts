import { gunzipSync, gzipSync } from 'node:zlib';
import { packImportedSave } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { SaveClient } from '../../../packages/sdk/src/saves/client.js';
import type { Outbox, OutboxEntry } from '../../../packages/sdk/src/saves/outbox.js';
import { encodeImportedGzip } from '../src/saves/imported-gzip.js';
import { putSaveRevision } from '../src/saves/store.js';
import { asUser } from './helpers.js';
import { base, ids, lease, saveHeaders, setup } from './saves-routes.fixture.js';

/* OGM #4310: Start over is the only upload that may replace an imported save the server cannot unpack. */

const compatibility = {
  upstream: 'u1',
  engine: 'e1',
  game: 'g1',
  mods: [],
  shim: 's1',
  format: 'f1',
  namespace: 'main',
};
const bundle = (version = 'f1') =>
  packImportedSave({
    saveSchemaVersion: 3,
    compatibility: { ...compatibility, format: version },
    files: [{ path: 'world', bytes: new Uint8Array([1, 2, 3]) }],
  });
const broken = Buffer.from('not a save bundle');
const startOver = { 'x-save-format': 'ogm-imported-v1', 'x-save-migrated-from': '1' };

/** A stored head, as if it was once accepted and no longer unpacks. */
async function world(head: { bytes?: Uint8Array; schema?: number; branchId?: string } = {}) {
  const { app, deps } = await setup();
  await lease(app);
  putSaveRevision(deps.sqlite, {
    userId: ids.user,
    gameId: ids.game,
    slotId: 'auto',
    ifMatch: 0,
    payload: await encodeImportedGzip(head.bytes ?? broken),
    branchId: head.branchId ?? ids.branch,
    buildId: ids.build,
    saveSchemaVersion: head.schema ?? 3,
    deviceId: ids.device,
    clientSeq: 1,
    reason: 'interval',
  });
  const put = async (headers: Record<string, string>, body?: Uint8Array) =>
    app.request(`${base}/auto`, {
      method: 'PUT',
      headers: { ...saveHeaders(2, 1), ...headers },
      body: gzipSync(body ?? (await bundle())),
    });
  const stored = async (revision?: number) => {
    const query = revision === undefined ? '' : `?revision=${revision}`;
    const response = await app.request(`${base}/auto${query}`, { headers: asUser(ids.user) });
    return {
      revision: response.headers.get('x-save-revision'),
      bytes: gunzipSync(Buffer.from(await response.arrayBuffer())),
    };
  };
  return { app, deps, put, stored };
}

it('stores a fresh save over an unreadable imported head on Start over, and keeps the old one', async () => {
  const { put, stored } = await world();
  const response = await put(startOver);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ revision: 2 });
  expect(new Uint8Array((await stored()).bytes)).toEqual(await bundle());
  expect((await stored(1)).bytes).toEqual(broken);
});

it.each<[string, Record<string, string>, Parameters<typeof world>[0]]>([
  ['without the choice', { 'x-save-format': 'ogm-imported-v1' }, {}],
  ['when the head seen is no longer the head', { ...startOver, 'x-save-migrated-from': '2' }, {}],
  ['when the upload is based on another head', { ...startOver, 'if-match': '0' }, {}],
  ['as a migration', { ...startOver, 'x-save-reason': 'migration' }, {}],
  ['over a save of a newer schema', startOver, { schema: 4 }],
  ['over a save of another branch', startOver, { branchId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ' }],
])('refuses to replace an unreadable imported head %s', async (_, headers, head) => {
  const { put, stored } = await world(head);
  expect((await put(headers)).status).toBe(422);
  expect(await stored()).toEqual({ revision: '1', bytes: broken });
});

it('refuses a Start over that is not an imported save', async () => {
  const { put, stored } = await world();
  const body = Buffer.from(JSON.stringify({ saveSchemaVersion: 3, data: {} }));
  expect((await put({ 'x-save-migrated-from': '1' }, body)).status).toBe(422);
  expect((await stored()).revision).toBe('1');
});

it('still protects a healthy imported save of another format from a Start over', async () => {
  const newer = await bundle('f2');
  const { put, stored } = await world({ bytes: newer });
  expect((await put(startOver)).status).toBe(409);
  expect(new Uint8Array((await stored()).bytes)).toEqual(newer);
});

it("never touches another player's save", async () => {
  const { app, put, stored } = await world();
  const asOther = { ...startOver, 'x-save-user': 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ' };
  expect((await put(asOther)).status).toBe(403);
  expect((await app.request(`${base}/auto`, { method: 'PUT' })).status).toBe(401);
  expect((await stored()).revision).toBe('1');
});

it("lets the player's save client start over on the real routes", async () => {
  const { app, stored } = await world();
  const entries = new Map<string, OutboxEntry>();
  const outbox = {
    queue: async (entry: OutboxEntry) => (entries.set(entry.key, entry), { prior: false }),
    getPending: async (key: string) => entries.get(key),
    pending: async () => [...entries.values()],
    acknowledge: async (entry: OutboxEntry) => void entries.delete(entry.key),
    localCopies: async () => [],
    close: () => {},
  };
  const client = new SaveClient<Uint8Array>({
    baseUrl: '/api/v1',
    userId: ids.user,
    gameId: ids.game,
    deviceId: ids.device,
    tabId: ids.tab,
    branchId: ids.branch,
    buildId: ids.build,
    outbox: outbox as unknown as Outbox,
    fetch: async (path, init = {}) => {
      const headers = new Headers(init.headers);
      for (const [name, value] of Object.entries(asUser(ids.user))) headers.set(name, value);
      return app.request(String(path), { ...init, headers });
    },
    onlineTarget: new EventTarget(),
  });
  try {
    await client.keepRevision('auto', 1);
    const fresh = { saveSchemaVersion: 3, data: await bundle(), reason: 'interval' as const };
    expect(await client.put('auto', fresh, { ifMatch: 1 })).toEqual({ state: 'saved_cloud', revision: 2 });
    expect((await stored(1)).bytes).toEqual(broken);
  } finally {
    client.dispose();
  }
});
