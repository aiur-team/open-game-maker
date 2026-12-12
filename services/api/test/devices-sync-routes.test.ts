import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { canonicalize, chainHash, pendingRecords, syncOnce, type HttpFn } from '@gm/device-sync/device';
import { DeviceStateResponseSchema, DeviceSyncResponseSchema, ScoreListResponseSchema } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { asc } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { claimDevice, mintClaimToken } from '../src/devices/pairing.js';
import { revokeDevice } from '../src/devices/store.js';
import * as artifacts from '../src/exports/artifact.js';
import { deviceSyncFixture, other, otherGame, owner, syncAt } from './device-sync-fixture.js';
import { fixtureId, makeLibraryFixture } from './devices-library-fixture.js';
import { asUser, makeApp } from './helpers.js';
import { ids } from './release-fixtures.js';

const root = '/api/v1';
const upload = `${root}/devices/me/sync`;

async function fixture() {
  const devices = deviceSyncFixture();
  const { app } = await makeApp(devices.deps);
  const authorization = {
    authorization: `Bearer ${devices.credential.deviceToken}`,
  };
  const post = (records: unknown[], headers: Record<string, string> = authorization, header = devices.header()) =>
    app.request(upload, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ header, records }),
    });
  const state = (gameIds: string[]) =>
    app.request(`${root}/devices/me/state?games=${gameIds.map(encodeURIComponent).join(',')}`, {
      headers: authorization,
    });
  return { ...devices, app, authorization, post, state };
}

it('authorizes only live paired devices, bounds the upload and state request, and enforces the signed header identity', async () => {
  const { app, authorization, deps, device, header, post, state } = await fixture();
  expect((await post([], {})).status).toBe(401);
  expect((await post([], asUser(owner.userId))).status).toBe(403);
  const mismatch = await post([], authorization, header({ device: 'dev_01JF0000000000000000000000' }));
  expect(mismatch.status).toBe(403);
  expect(await mismatch.json()).toMatchObject({ error: 'device_mismatch' });
  expect((await post(Array<unknown>(501).fill(null))).status).toBe(400);
  expect((await state(Array.from({ length: 65 }, (_, index) => `g-test-${index}`))).status).toBe(400);

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.alloc(1024 * 1024));
      controller.enqueue(Buffer.alloc(1024 * 1024));
      controller.enqueue(Buffer.alloc(1));
      controller.close();
    },
  });
  const streamed = new Request('http://localhost/api/v1/devices/me/sync', {
    method: 'POST',
    headers: { ...authorization, 'content-type': 'application/json' },
    body,
    duplex: 'half',
  } as RequestInit);
  const oversized = await app.request(streamed);
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toEqual({ error: 'payload_too_large' });
  expect(revokeDevice(deps.db, owner.userId, device.id)).toBe(true);
  expect((await post([])).status).toBe(401);
  expect((await state([])).status).toBe(401);
});

it('limits a paired device to sixty uploads per minute', async () => {
  const { post } = await fixture();
  const results: number[] = [];
  for (let index = 0; index < 61; index += 1) results.push((await post([])).status);
  expect(results.slice(0, 60)).toEqual(Array<number>(60).fill(200));
  expect(results[60]).toBe(429);
});

it('keeps a new device owner’s name off scores submitted before transfer', async () => {
  const { app, deps, device, post, score } = await fixture();
  const submitted = await post([score(1)]);
  expect(DeviceSyncResponseSchema.parse(await submitted.json()).results).toMatchObject([{ status: 'accepted' }]);

  const scores = async () => {
    const response = await app.request(`${root}/games/${ids.game}/scores?board=high&scope=household`, {
      headers: asUser(owner.userId),
    });
    expect(response.status).toBe(200);
    return ScoreListResponseSchema.parse(await response.json());
  };
  expect((await scores()).entries).toMatchObject([{ value: 100, deviceName: device.name }]);

  expect(revokeDevice(deps.db, owner.userId, device.id)).toBe(true);
  const { claimToken } = mintClaimToken(deps, { userId: other.userId, gameIds: [otherGame] });
  claimDevice(deps, {
    claimToken,
    deviceId: device.id,
    publicKey: device.publicKey,
    kind: 'miyoo',
    name: 'New handheld name',
  });

  const { entries } = await scores();
  expect(entries).toMatchObject([{ value: 100 }]);
  expect(entries[0]).not.toHaveProperty('deviceName');
});

it('refreshes authorized save heads and clean household/profile bests, and preserves owner profile mappings', async () => {
  const { app, authorization, device, post, save, score, state, store } = await fixture();
  const profileId = store.profiles()[0]!.profileId;
  const clean = score(1, { value: 125, player: 'Mia' });
  const questionable = score(2, {
    value: 900_000,
    prev: chainHash(clean),
    player: 'Too high',
  });
  const response = await post([clean, questionable, save(3, 0)]);
  const sync = DeviceSyncResponseSchema.parse(await response.json());
  expect(sync.results.map(({ status }) => status)).toEqual(['accepted', 'flagged', 'save_applied']);

  const read = await state([ids.game, otherGame]);
  expect(read.status).toBe(200);
  expect(read.headers.get('cache-control')).toBe('no-store');
  const snapshot = DeviceStateResponseSchema.parse(await read.json());
  expect(snapshot.profiles).toMatchObject([{ profileId, userId: owner.userId }]);
  expect(snapshot.games).toMatchObject([
    {
      gameId: ids.game,
      latestReleaseId: null,
      updateUrl: null,
      saves: [{ profileId, slotId: 'auto', headRevision: 1, saveSchemaVersion: 1 }],
      bests: [
        { board: 'high', player: 'Mia', value: 125 },
        { board: 'high', profileId, player: 'Mia', value: 125 },
      ],
    },
  ]);
  const payload = snapshot.games[0]!.saves[0]!.payloadGzipB64;
  expect(JSON.parse(gunzipSync(Buffer.from(payload, 'base64')).toString('utf8'))).toEqual({
    saveSchemaVersion: 1,
    data: { level: 3 },
  });

  const mapping = `${root}/me/devices/${device.id}/profiles/${profileId}`;
  const patch = (headers: Record<string, string>, userId: string | null) =>
    app.request(mapping, {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
  expect((await patch(authorization, null)).status).toBe(403);
  expect((await patch(asUser(other.userId), other.userId)).status).toBe(404);
  expect((await patch(asUser(owner.userId), other.userId)).status).toBe(403);
  expect((await patch(asUser(owner.userId), null)).status).toBe(200);
  expect((await post([])).status).toBe(200);
  expect(await (await state([ids.game])).json()).toMatchObject({
    profiles: [{ profileId, userId: null }],
    games: [{ saves: [] }],
  });
  expect((await patch(asUser(owner.userId), owner.userId)).status).toBe(200);
});

it('returns only the requested current library download and skips an older compatible archive', async () => {
  const rights = vi.spyOn(artifacts, 'checkExportRights').mockResolvedValue([]);
  try {
    const { app, deps, game, build, pair } = await makeLibraryFixture();
    const requested = game(1);
    const untouched = game(2);
    const current = await build(requested, 11, { sequence: 1 });
    await build(untouched, 21, { sequence: 1 });
    const device = pair([requested.gameId, untouched.gameId]);
    const headers = { authorization: `Bearer ${device.deviceToken}` };
    const read = () => app.request(`${root}/devices/me/state?games=${requested.gameId}`, { headers });
    const first = DeviceStateResponseSchema.parse(await (await read()).json());
    const path = `${root}/devices/me/files/games/${requested.gameId}/${current.buildId}`;
    expect(first.games).toMatchObject([
      {
        gameId: requested.gameId,
        latestReleaseId: fixtureId('rel', 11),
        updateUrl: `${deps.config.publicOrigin}${path}`,
      },
    ]);
    expect(rights).toHaveBeenCalledTimes(1);
    const file = await app.request(path, { method: 'HEAD', headers });
    expect(file.status).toBe(200);
    expect(file.headers.get('etag')).toBe(`"${current.sha256}"`);

    await build(requested, 12, { sequence: 2, packed: false });
    const later = DeviceStateResponseSchema.parse(await (await read()).json());
    expect(later.games).toMatchObject([
      {
        gameId: requested.gameId,
        latestReleaseId: fixtureId('rel', 12),
        updateUrl: null,
      },
    ]);
    expect(rights).toHaveBeenCalledTimes(2);
  } finally {
    rights.mockRestore();
  }
});

it('replays the actual client against Hono after the middle of 1,500 committed scores loses its response', async () => {
  const { app, credential, deps, platform, score, store } = await fixture();
  const local = join(platform.root, 'data', ids.game);
  platform.fs.mkdirp(local);
  const lines: string[] = [];
  let previous = '';
  for (let seq = 1; seq <= 1500; seq += 1) {
    const record = score(seq, {
      prev: previous,
      at: new Date(syncAt.getTime() + seq * 1000).toISOString(),
    });
    lines.push(canonicalize(record));
    previous = chainHash(record);
  }
  platform.fs.appendText(join(local, 'scores.jsonl'), `${lines.join('\n')}\n`);

  let uploads = 0;
  const http: HttpFn = async ({ method, url, headers, body }) => {
    const destination = new URL(url);
    const response = await app.request(destination.pathname + destination.search, { method, headers, body });
    const result = { status: response.status, body: await response.text() };
    if (method === 'POST' && ++uploads === 2) {
      expect(result.status).toBe(200);
      throw new Error('Fixture disconnected after the server committed');
    }
    return result;
  };
  const options = {
    store,
    http,
    apiBase: credential.apiBase,
    deviceToken: credential.deviceToken,
  };
  expect(await syncOnce(options)).toMatchObject({
    sent: 1000,
    accepted: 500,
    errors: ['Device sync could not confirm the batch'],
  });
  expect(pendingRecords(store)[0]?.seq).toBe(501);
  expect(await syncOnce(options)).toMatchObject({
    sent: 1000,
    accepted: 500,
    duplicates: 500,
    errors: [],
  });
  expect(pendingRecords(store)).toEqual([]);
  expect(uploads).toBe(4);
  expect(deps.sqlite.prepare('SELECT count(*) AS count FROM game_scores').get()).toEqual({ count: 1500 });
  expect(deps.sqlite.prepare('SELECT count(*) AS count FROM device_record_receipts').get()).toEqual({ count: 1500 });
  const batches = deps.db.select().from(schema.deviceSyncBatches).orderBy(asc(schema.deviceSyncBatches.maxSeq)).all();
  expect(batches.map(({ maxSeq }) => maxSeq)).toEqual([500, 1000, 1000, 1500]);
  expect(batches.map(({ duplicates }) => duplicates).sort((a, b) => a - b)).toEqual([0, 0, 0, 500]);
}, 45_000);
