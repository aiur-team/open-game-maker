import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import { get as getHttps, type RequestOptions } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { handheldLibrarySchema } from '@ogm/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startFakeHandheldApi, type FakeApi, type FakeLibraryInput } from '../src/handheld/fake-api.js';

const deviceId = 'dev_01JF0000000000000000000000';
const deviceToken = `ogd1.${deviceId}.test-token`;
const deviceHeaders = { Authorization: `Bearer ${deviceToken}` };
const gameId = 'g_00000000-0000-4000-8000-000000000001';
const buildId = 'bld_01JX0000000000000000000001';
const releaseId = 'rel_01JX0000000000000000000001';
const libraryQuery = '/devices/me/library?target=miyoo-mini&runtime=0.3.0';
const gameRoute = `/devices/me/files/games/${gameId}/${buildId}`;
const runtimeRoute = '/devices/me/files/runtime/0.3.0';
const pak = Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 251));
const runtime = Buffer.from('fake player archive');
const claim = {
  claimToken: 'ogp1.valid',
  deviceId,
  publicKey: Buffer.alloc(32, 1).toString('base64url'),
  name: 'Miyoo Mini Flip',
  kind: 'miyoo',
  runtime: 'ogm-miyoo/0.3.0',
};
const syncHeader = { v: 1, type: 'header', device: deviceId, runtime: claim.runtime, profiles: [] };

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

let scratch: string;
let pakPath: string;
let runtimePath: string;
let input: FakeLibraryInput;
let api: FakeApi;

function deviceRequest(route: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', deviceHeaders.Authorization);
  return fetch(api.apiBase + route, { ...init, headers });
}

function postJson(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

type DownloadResult = { status?: number; size?: string; bytes: Buffer; error?: string };

function readDownload(url: string): Promise<DownloadResult> {
  return new Promise((resolve) => {
    const request = get(url, { headers: deviceHeaders }, (response) => {
      const chunks: Buffer[] = [];
      const result = (error?: string) => ({
        status: response.statusCode,
        size: response.headers['content-length'],
        bytes: Buffer.concat(chunks),
        error,
      });
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.once('end', () => resolve(result()));
      response.once('error', (error: NodeJS.ErrnoException) => resolve(result(error.code)));
    });
    request.once('error', (error: NodeJS.ErrnoException) => resolve({ bytes: Buffer.alloc(0), error: error.code }));
    request.setTimeout(2000, () => request.destroy(new Error('timed out reading fake API')));
  });
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'gm-handheld-fake-api-'));
  pakPath = join(scratch, 'dot-chase.ogmpak');
  runtimePath = join(scratch, 'player.zip');
  await Promise.all([writeFile(pakPath, pak), writeFile(runtimePath, runtime)]);
  input = {
    games: [
      {
        path: pakPath,
        gameId,
        slug: 'dot-chase',
        title: 'Dot Chase',
        kind: 'ogm',
        buildId,
        releaseId,
        releaseSeq: 1,
        version: '1.0.0',
        minRuntime: '0.3.0',
      },
    ],
    runtime: { path: runtimePath, version: '0.3.0' },
  };
});

afterAll(async () => {
  if (scratch) await rm(scratch, { force: true, recursive: true });
});

describe('fake handheld HTTP API', () => {
  beforeEach(async () => {
    api = await startFakeHandheldApi({
      library: input,
      deviceTokens: [deviceToken],
      claimTokens: ['ogp1.valid'],
      expiredClaimTokens: ['ogp1.expired'],
    });
  });

  afterEach(async () => {
    await api?.close();
  });

  it('serves a valid library with download URLs, lengths and digests from real files', async () => {
    const response = await deviceRequest(libraryQuery);
    expect(response.status).toBe(200);
    const library = handheldLibrarySchema.parse(await response.json());
    expect(library.target).toBe('miyoo-mini');
    expect(library.games).toEqual([
      {
        gameId,
        buildId,
        releaseId,
        releaseSeq: 1,
        version: '1.0.0',
        slug: 'dot-chase',
        title: 'Dot Chase',
        kind: 'ogm',
        minRuntime: '0.3.0',
        url: api.apiBase + gameRoute,
        sha256: sha256(pak),
        sizeBytes: pak.length,
      },
    ]);
    expect(library.runtime).toEqual({
      version: '0.3.0',
      url: api.apiBase + runtimeRoute,
      sha256: sha256(runtime),
      sizeBytes: runtime.length,
    });
  });

  it('returns 304 for the current library ETag and rejects a different target', async () => {
    const library = await deviceRequest(libraryQuery);
    const etag = library.headers.get('etag');
    expect(etag).toMatch(/^W\/"[a-f0-9]{64}"$/);
    const generatedAt = '2026-12-11T14:03:22Z';
    await api.setLibrary({ ...input, generatedAt });
    const newer = await deviceRequest(libraryQuery);
    expect(await newer.json()).toMatchObject({ generatedAt });
    expect(newer.headers.get('etag')).toBe(etag);
    const unchanged = await deviceRequest(libraryQuery, { headers: { 'If-None-Match': etag!.slice(2) } });
    expect(unchanged.status).toBe(304);
    expect(await unchanged.text()).toBe('');

    const wrongTarget = await deviceRequest('/devices/me/library?target=steam-deck');
    expect(wrongTarget.status).toBe(422);
    expect(await wrongTarget.json()).toMatchObject({ error: 'target_mismatch' });
  });

  it.each([libraryQuery, gameRoute, runtimeRoute, '/devices/me/state'])(
    'requires a device bearer for %s',
    async (route) => {
      const response = await fetch(api.apiBase + route);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'unauthorized' });
    },
  );

  it('rejects an unknown device token and authorizes sync before ingesting', async () => {
    const unknown = await fetch(api.apiBase + libraryQuery, { headers: { Authorization: 'Bearer ogd1.unknown' } });
    expect(unknown.status).toBe(401);

    const sync = await fetch(
      api.apiBase + '/devices/me/sync',
      postJson({
        header: syncHeader,
        records: [{ id: `${deviceId}:1`, seq: 1 }],
      }),
    );
    expect(sync.status).toBe(401);
    expect(api.synced().size).toBe(0);
  });

  it('downloads a full pak with its length, digest and range headers', async () => {
    const response = await deviceRequest(gameRoute);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-length')).toBe(String(pak.length));
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('etag')).toBe(`"${sha256(pak)}"`);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(pak);
  });

  it('supports runtime downloads and HEAD with the same metadata', async () => {
    const headers = await deviceRequest(runtimeRoute, { method: 'HEAD', headers: { Range: 'bytes=1-' } });
    expect(headers.status).toBe(200);
    expect(headers.headers.get('content-length')).toBe(String(runtime.length));
    expect(headers.headers.has('content-range')).toBe(false);
    expect(headers.headers.get('etag')).toBe(`"${sha256(runtime)}"`);
    expect(await headers.text()).toBe('');

    const response = await deviceRequest(runtimeRoute);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(runtime);
  });

  it('revalidates a cached archive before processing its range', async () => {
    const etag = `"${sha256(pak)}"`;
    const response = await deviceRequest(gameRoute, {
      headers: { 'If-None-Match': `"other", W/${etag}`, Range: 'bytes=1000-' },
    });
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe(etag);
    expect(response.headers.has('content-range')).toBe(false);
    expect(await response.text()).toBe('');
  });

  it.each([
    ['bytes=1000-', 1000, pak.length - 1],
    ['bytes=10-19', 10, 19],
    ['bytes=-25', pak.length - 25, pak.length - 1],
  ] as const)('serves only the requested download range %s', async (range, start, end) => {
    const response = await deviceRequest(gameRoute, { headers: { Range: range } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${pak.length}`);
    expect(response.headers.get('content-length')).toBe(String(end - start + 1));
    expect(Buffer.from(await response.arrayBuffer())).toEqual(pak.subarray(start, end + 1));
  });

  it('returns 416 for a range past the end and a full body for a stale If-Range', async () => {
    const outside = await deviceRequest(gameRoute, { headers: { Range: `bytes=${pak.length}-` } });
    expect(outside.status).toBe(416);
    expect(outside.headers.get('content-range')).toBe(`bytes */${pak.length}`);

    const stale = await deviceRequest(gameRoute, { headers: { Range: 'bytes=1000-', 'If-Range': '"old"' } });
    expect(stale.status).toBe(200);
    expect(Buffer.from(await stale.arrayBuffer())).toEqual(pak);
  });

  it('serves only files registered for the current fixtures', async () => {
    const unknown = await deviceRequest(`/devices/me/files/games/${gameId}/bld_unknown`);
    expect(unknown.status).toBe(404);
    const otherRuntime = await deviceRequest('/devices/me/files/runtime/0.9.9');
    expect(otherRuntime.status).toBe(404);
  });

  it('truncates a download once, resumes at the logged byte offset and reproduces the original digest', async () => {
    api.setFaults([{ route: 'download', kind: 'truncate', afterBytes: 1000, times: 1 }]);
    const interrupted = await readDownload(api.apiBase + gameRoute);
    expect(interrupted).toEqual({
      status: 200,
      size: String(pak.length),
      bytes: pak.subarray(0, 1000),
      error: 'ECONNRESET',
    });

    const response = await deviceRequest(gameRoute, { headers: { Range: `bytes=${interrupted.bytes.length}-` } });
    expect(response.status).toBe(206);
    const complete = Buffer.concat([interrupted.bytes, Buffer.from(await response.arrayBuffer())]);
    expect(sha256(complete)).toBe(sha256(pak));

    const path = '/api/v1' + gameRoute;
    const entries = api.log().filter((entry) => entry.path === path);
    expect(entries).toMatchObject([
      { method: 'GET', path, status: 200, bytes: 1000, fault: 'truncate' },
      { method: 'GET', path, range: 'bytes=1000-', status: 206, bytes: pak.length - 1000 },
    ]);
    const requestLog = await fetch(api.url + '/__log');
    expect(requestLog.status).toBe(200);
    expect(await requestLog.json()).toEqual(expect.arrayContaining(entries));
  });

  it('changes only the last byte for badsha while preserving the advertised digest and size', async () => {
    const response = await deviceRequest(gameRoute + '?fault=badsha');
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBe(`"${sha256(pak)}"`);
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.length).toBe(pak.length);
    expect(body.subarray(0, -1)).toEqual(pak.subarray(0, -1));
    expect(body.at(-1)).toBe(pak[pak.length - 1] ^ 0xff);
    expect(sha256(body)).not.toBe(sha256(pak));
  });

  it('keeps a one-shot checksum fault until a response sends the last archive byte', async () => {
    api.setFaults([{ route: 'download', kind: 'badsha', times: 1 }]);

    const cached = await deviceRequest(gameRoute, { headers: { 'If-None-Match': `"${sha256(pak)}"` } });
    expect(cached.status).toBe(304);
    const prefix = await deviceRequest(gameRoute, { headers: { Range: 'bytes=0-9' } });
    expect(prefix.status).toBe(206);
    expect(Buffer.from(await prefix.arrayBuffer())).toEqual(pak.subarray(0, 10));

    const damaged = await deviceRequest(gameRoute, { headers: { Range: 'bytes=10-' } });
    const tail = Buffer.from(pak.subarray(10));
    tail[tail.length - 1] ^= 0xff;
    expect(damaged.status).toBe(206);
    expect(Buffer.from(await damaged.arrayBuffer())).toEqual(tail);
    expect(
      api
        .log()
        .slice(-3)
        .map(({ fault }) => fault),
    ).toEqual([null, null, 'badsha']);

    const recovered = await deviceRequest(gameRoute);
    expect(Buffer.from(await recovered.arrayBuffer())).toEqual(pak);
  });

  it('applies injected status faults for a bounded count or one query request', async () => {
    api.setFaults([{ route: 'library', kind: '500', times: 2 }]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await deviceRequest(libraryQuery);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'injected' });
    }

    const queryFault = await deviceRequest(libraryQuery + '&fault=401');
    expect(queryFault.status).toBe(401);
    expect(await queryFault.json()).toEqual({ error: 'injected' });
    const healthy = await deviceRequest(libraryQuery);
    expect(healthy.status).toBe(200);
  });

  it('sets and clears server faults over HTTP', async () => {
    const faultUrl = api.url + '/__fault';
    expect((await fetch(faultUrl, postJson({ faults: [{ route: 'health', kind: '404' }] }))).ok).toBe(true);
    const faulted = await fetch(api.url + '/healthz');
    expect(faulted.status).toBe(404);
    expect(await faulted.json()).toEqual({ error: 'injected' });
    expect((await fetch(faultUrl, { method: 'DELETE' })).ok).toBe(true);
    expect(await (await fetch(api.url + '/healthz')).json()).toEqual({ ok: true });
  });

  it('delays the selected response for a slow fault', async () => {
    const delayMs = 60;
    api.setFaults([{ route: 'library', kind: 'slow', ms: delayMs }]);
    const start = performance.now();
    const response = await deviceRequest(libraryQuery);
    expect(response.status).toBe(200);
    expect(performance.now() - start).toBeGreaterThanOrEqual(delayMs - 1);
  });

  it('rejects slow fault durations that would overflow the timer', async () => {
    const faultUrl = api.url + '/__fault';
    const fault = { route: 'library', kind: 'slow' };
    const maximum = await fetch(faultUrl, postJson({ faults: [{ ...fault, ms: 2_147_483_647 }] }));
    expect(maximum.status).toBe(200);
    const overflowing = await fetch(faultUrl, postJson({ faults: [{ ...fault, ms: 2_147_483_648 }] }));
    expect(overflowing.status).toBe(400);
    expect(await overflowing.json()).toEqual({ error: 'invalid_faults' });
  });

  it('drops the connection before writing HTTP headers', async () => {
    api.setFaults([{ route: 'library', kind: 'drop' }]);
    const dropped = await readDownload(api.apiBase + libraryQuery);
    expect(dropped).toEqual({ bytes: Buffer.alloc(0), error: 'ECONNRESET' });
  });

  it('claims a device once and admits the issued token to the device routes', async () => {
    const claimUrl = api.apiBase + '/devices/pair/claim';
    const claimedDeviceId = 'dev_01JF0000000000000000000001';
    const name = 'Miyoo Mini Flip for the whole neighborhood';
    const pairingRequest = { ...claim, deviceId: claimedDeviceId, name };
    const response = await fetch(claimUrl, postJson(pairingRequest));
    expect(response.status).toBe(200);
    const pairing = await response.json();
    expect(pairing).toEqual({
      deviceToken: expect.stringContaining(`ogd1.${claimedDeviceId}.`),
      deviceId: claimedDeviceId,
      userId: 'u_fake',
      displayName: 'Kevin',
      apiBase: api.apiBase,
    });
    const library = await fetch(api.apiBase + libraryQuery, {
      headers: { Authorization: `Bearer ${pairing.deviceToken}` },
    });
    expect(library.status).toBe(200);
    expect(handheldLibrarySchema.parse(await library.json()).device).toEqual({
      deviceId: claimedDeviceId,
      name: name.slice(0, 40),
    });

    const reuse = await fetch(claimUrl, postJson(pairingRequest));
    expect(reuse.status).toBe(409);
    expect(await reuse.json()).toEqual({ error: 'claim_token_used' });
  });

  it.each([
    [{ claimToken: 'ogp1.expired' }, 410, 'claim_token_expired'],
    [{ claimToken: 'ogp1.unknown' }, 401, 'unauthorized'],
    [{ publicKey: 'abc' }, 422, 'invalid_public_key'],
  ] as const)('rejects invalid pairing credentials %#', async (overrides, status, error) => {
    const response = await fetch(api.apiBase + '/devices/pair/claim', postJson({ ...claim, ...overrides }));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error });
  });

  it('syncs scores idempotently across JSON and NDJSON retries', async () => {
    const records = [
      { id: `${deviceId}:2`, seq: 2, type: 'score', gameId, board: 'high', value: 4200 },
      { id: `${deviceId}:1`, seq: 1, type: 'score', gameId, board: 'high', value: 500 },
    ];
    const first = await deviceRequest('/devices/me/sync', postJson({ header: syncHeader, records }));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      results: expect.arrayContaining(records.map(({ id }) => expect.objectContaining({ id, status: 'accepted' }))),
      syncedThrough: 2,
    });
    const retry = await deviceRequest('/devices/me/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-ndjson' },
      body:
        [syncHeader, ...records.map((record) => ({ ...record, value: 0 }))]
          .map((row) => JSON.stringify(row))
          .join('\n') + '\n',
    });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({
      results: expect.arrayContaining(records.map(({ id }) => expect.objectContaining({ id, status: 'duplicate' }))),
      syncedThrough: 2,
    });
    expect(api.synced()).toEqual(new Map(records.map((record) => [record.id, record])));
  });

  it('rejects score records with malformed ids or sequences', async () => {
    const validRecord = { id: `${deviceId}:5`, seq: 5 };
    const response = await deviceRequest(
      '/devices/me/sync',
      postJson({
        header: syncHeader,
        records: [
          { id: 'invalid', seq: 1 },
          { id: `${deviceId}:2`, seq: 2.5 },
          { seq: 3 },
          { id: '', seq: 4 },
          { id: `${deviceId}:9007199254740992`, seq: Number.MAX_SAFE_INTEGER + 1 },
          { id: `${deviceId}:0`, seq: -1 },
          validRecord,
          { id: validRecord.id, seq: 100 },
        ],
      }),
    );
    expect(response.status).toBe(200);
    const rejected = { status: 'rejected', flags: ['invalid_record'] };
    expect(await response.json()).toEqual({
      results: [
        { id: 'invalid', ...rejected },
        { id: `${deviceId}:2`, ...rejected },
        rejected,
        rejected,
        { id: `${deviceId}:9007199254740992`, ...rejected },
        { id: `${deviceId}:0`, ...rejected },
        { id: validRecord.id, status: 'accepted', flags: [] },
        { id: validRecord.id, ...rejected },
      ],
      syncedThrough: validRecord.seq,
    });
    expect(api.synced()).toEqual(new Map([[validRecord.id, validRecord]]));
  });

  it('rejects an oversized sync body without ingesting any records', async () => {
    const response = await deviceRequest('/devices/me/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: ' '.repeat(2 * 1024 * 1024 + 1),
    });
    expect(response.status).toBe(413);
    expect(api.synced().size).toBe(0);
  });

  it('returns state for the requested game only', async () => {
    const anotherGame = { ...input.games[0], gameId: 'g_00000000-0000-4000-8000-000000000002', slug: 'other-game' };
    await api.setLibrary({ ...input, games: [...input.games, anotherGame] });
    const response = await deviceRequest(`/devices/me/state?games=${gameId},g_unknown`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      games: [{ gameId, latestReleaseId: releaseId, saves: [], bests: [] }],
      profiles: [],
    });
  });

  it('publishes new fixture metadata and handles a missing runtime', async () => {
    const buildId = 'bld_01JX0000000000000000000002';
    const updated = Buffer.from('new game build');
    const path = join(scratch, 'updated.ogmpak');
    await writeFile(path, updated);
    await api.setLibrary({ games: [{ ...input.games[0], buildId, path }], runtime: null });

    const response = await deviceRequest(libraryQuery);
    expect(response.status).toBe(200);
    const library = handheldLibrarySchema.parse(await response.json());
    expect(library.runtime).toBeNull();
    expect(library.games).toMatchObject([{ buildId, sha256: sha256(updated), sizeBytes: updated.length }]);
    const download = await fetch(library.games[0].url, { headers: deviceHeaders });
    expect(Buffer.from(await download.arrayBuffer())).toEqual(updated);
  });

  it('resumes a registered build after republishing the same game', async () => {
    const oldPath = join(scratch, 'superseded.ogmpak');
    const newPath = join(scratch, 'republished.ogmpak');
    await Promise.all([writeFile(oldPath, pak), writeFile(newPath, 'new build')]);
    await api.setLibrary({ ...input, games: [{ ...input.games[0], path: oldPath }] });
    api.setFaults([{ route: 'download', kind: 'truncate', afterBytes: 1000, times: 1 }]);
    const interrupted = await readDownload(api.apiBase + gameRoute);
    expect(interrupted.bytes).toEqual(pak.subarray(0, 1000));

    const nextBuild = { ...input.games[0], buildId: 'bld_01JX0000000000000000000002', path: newPath };
    await api.setLibrary({ ...input, games: [nextBuild] });

    const response = await deviceRequest(libraryQuery);
    const library = handheldLibrarySchema.parse(await response.json());
    expect(library.games.map((game) => game.buildId)).toEqual([nextBuild.buildId]);
    const resumed = await deviceRequest(gameRoute, { headers: { Range: `bytes=${interrupted.bytes.length}-` } });
    expect(resumed.status).toBe(206);
    expect(Buffer.concat([interrupted.bytes, Buffer.from(await resumed.arrayBuffer())])).toEqual(pak);

    await rm(oldPath);
    expect((await deviceRequest(gameRoute, { headers: { Range: 'bytes=1000-' } })).status).toBe(404);

    await api.setLibrary({ ...input, games: [] });
    expect((await fetch(library.games[0].url, { headers: deviceHeaders })).status).toBe(404);
  });

  it('resumes the previous runtime version while its archive remains installed', async () => {
    const oldPath = join(scratch, 'superseded-player.zip');
    const newPath = join(scratch, 'republished-player.zip');
    await Promise.all([writeFile(oldPath, runtime), writeFile(newPath, 'new runtime')]);
    await api.setLibrary({ ...input, runtime: { path: oldPath, version: '0.3.0' } });
    api.setFaults([{ route: 'download', kind: 'truncate', afterBytes: 4, times: 1 }]);
    const interrupted = await readDownload(api.apiBase + runtimeRoute);
    expect(interrupted.bytes).toEqual(runtime.subarray(0, 4));

    await api.setLibrary({ ...input, runtime: { path: newPath, version: '0.4.0' } });
    const response = await deviceRequest(libraryQuery);
    const library = handheldLibrarySchema.parse(await response.json());
    expect(library.runtime?.version).toBe('0.4.0');

    const resume = { headers: { Range: `bytes=${interrupted.bytes.length}-` } };
    const resumed = await deviceRequest(runtimeRoute, resume);
    expect(resumed.status).toBe(206);
    expect(Buffer.concat([interrupted.bytes, Buffer.from(await resumed.arrayBuffer())])).toEqual(runtime);

    await rm(oldPath);
    expect((await deviceRequest(runtimeRoute, resume)).status).toBe(404);
  });

  it('retires a superseded URL when its fixture path now contains a different archive', async () => {
    const path = join(scratch, 'reused-build.ogmpak');
    await writeFile(path, pak);
    await api.setLibrary({ ...input, games: [{ ...input.games[0], path }] });

    const buildId = 'bld_01JX0000000000000000000002';
    await writeFile(path, 'replacement build');
    await api.setLibrary({ ...input, games: [{ ...input.games[0], buildId, path }] });

    expect((await deviceRequest(gameRoute)).status).toBe(404);
  });

  it('rejects a retained archive whose bytes have been replaced without a new publication', async () => {
    const original = join(scratch, 'original.ogmpak');
    const updated = join(scratch, 'updated.ogmpak');
    await Promise.all([writeFile(original, pak), writeFile(updated, 'newer build')]);
    await api.setLibrary({ ...input, games: [{ ...input.games[0], path: original }] });
    const buildId = 'bld_01JX0000000000000000000002';
    await api.setLibrary({ ...input, games: [{ ...input.games[0], buildId, path: updated }] });

    const resume = { headers: { Range: 'bytes=1000-' } };
    const previous = await deviceRequest(gameRoute, resume);
    expect(previous.status).toBe(206);
    expect(Buffer.from(await previous.arrayBuffer())).toEqual(pak.subarray(1000));

    await writeFile(original, Buffer.alloc(pak.length, 0xff));
    const replaced = await deviceRequest(gameRoute, resume);
    expect(replaced.status).toBe(404);
    expect(await replaced.json()).toEqual({ error: 'not_in_library' });
  });

  it('keeps the current fixtures when the replacement fails contract validation', async () => {
    const invalid = { ...input, games: [{ ...input.games[0], slug: 'Invalid Slug' }] };
    await expect(api.setLibrary(invalid)).rejects.toThrow();
    const response = await deviceRequest(libraryQuery);
    expect(response.status).toBe(200);
    const library = handheldLibrarySchema.parse(await response.json());
    expect(library.games).toMatchObject([{ buildId, slug: 'dot-chase', sha256: sha256(pak) }]);
  });
});

async function withCli(
  args: string[],
  check: (address: Pick<FakeApi, 'url' | 'apiBase'>) => Promise<void>,
  faults = '',
) {
  const cli = fileURLToPath(new URL('../dist/handheld/fake-api.js', import.meta.url));
  const child = spawn(process.execPath, [cli, ...args], {
    env: { OGM_FAKE_FAULT: faults },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  const exit = once(child, 'close');
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(4000) }),
      exit.then(([code, signal]) => {
        throw new Error(`fake API CLI exited (${code ?? signal}): ${stderr}`);
      }),
    ]);
    await check(JSON.parse(line) as Pick<FakeApi, 'url' | 'apiBase'>);
  } finally {
    lines.close();
    child.kill();
    await exit;
  }
}

it('runs as a CLI and seeds faults from the environment', async () => {
  await withCli(
    ['--port', '0', '--runtime', runtimePath, '--runtime-version', '0.3.0', '--pak', pakPath, '--token', deviceToken],
    async ({ url, apiBase }) => {
      expect(new URL(url).hostname).toBe('127.0.0.1');
      expect(apiBase).toBe(url + '/api/v1');
      expect(await (await fetch(url + '/healthz')).json()).toEqual({ ok: true });
      const library = await fetch(apiBase + libraryQuery, { headers: deviceHeaders });
      expect(library.status).toBe(404);
      expect(await library.json()).toEqual({ error: 'injected' });
    },
    'library:404',
  );
});

it.each(['dot-chase', 'dot-chase-mini', 'a'.repeat(64)])(
  'publishes the game slug %s from a bare --pak path',
  async (slug) => {
    const path = join(scratch, `${slug}-mini.ogmpak`);
    await writeFile(path, pak);
    await withCli(['--pak', path, '--token', deviceToken], async ({ apiBase }) => {
      const response = await fetch(apiBase + libraryQuery, { headers: deviceHeaders });
      expect(response.status).toBe(200);
      const library = handheldLibrarySchema.parse(await response.json());
      expect(library.games).toMatchObject([{ slug, sha256: sha256(pak) }]);
    });
  },
);

const opensslAvailable = spawnSync('openssl', ['version'], { stdio: 'ignore' }).status === 0;

async function fixtureCa(): Promise<Buffer> {
  const run = promisify(execFile);
  const key = ['-nodes', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256'];
  const openssl = (args: string[]) => run('openssl', args, { cwd: scratch });
  await openssl([
    'req',
    '-x509',
    ...key,
    '-subj',
    '/CN=OGM fixture CA',
    '-days',
    '1',
    '-keyout',
    'ca.key',
    '-out',
    'ca.crt',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
  ]);
  await openssl(['req', '-new', ...key, '-subj', '/CN=127.0.0.1', '-keyout', 'server.key', '-out', 'server.csr']);
  await writeFile(join(scratch, 'server.ext'), 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  await openssl([
    'x509',
    '-req',
    '-in',
    'server.csr',
    '-CA',
    'ca.crt',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-out',
    'server.crt',
    '-days',
    '1',
    '-extfile',
    'server.ext',
  ]);
  return readFile(join(scratch, 'ca.crt'));
}

function trustedRequest(url: string, options: RequestOptions): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    getHttps(url, { ...options, signal: AbortSignal.timeout(2000) }, resolve).once('error', reject);
  });
}

it.skipIf(!opensslAvailable)('serves the CLI over TLS with a fixture CA (requires OpenSSL CLI)', async () => {
  const ca = await fixtureCa();
  await withCli(['--tls', scratch, '--pak', pakPath, '--token', deviceToken], async ({ url, apiBase }) => {
    expect(new URL(url).origin).toMatch(/^https:\/\/127\.0\.0\.1:/);
    const health = await trustedRequest(url + '/healthz', { ca, method: 'HEAD' });
    expect(health.statusCode).toBe(200);
    expect(health.headers.date).toBeTruthy();
    expect(await text(health)).toBe('');

    const response = await trustedRequest(apiBase + libraryQuery, { ca, headers: deviceHeaders });
    expect(response.statusCode).toBe(200);
    const library = handheldLibrarySchema.parse(JSON.parse(await text(response)));
    expect(new URL(library.games[0].url).origin).toBe(url);
  });
});

it.skipIf(!opensslAvailable)('closes the API when a TLS peer is still connecting (requires OpenSSL CLI)', async () => {
  await fixtureCa();
  const [key, cert] = await Promise.all([readFile(join(scratch, 'server.key')), readFile(join(scratch, 'server.crt'))]);
  const server = await startFakeHandheldApi({ library: input, tls: { key, cert } });
  const url = new URL(server.url);
  const peer = connect(Number(url.port), url.hostname);
  const deadline = new AbortController();
  let closing: Promise<void> | undefined;
  try {
    await once(peer, 'connect', { signal: AbortSignal.timeout(2000) });
    // Give the loopback server time to accept the transport before it closes.
    await delay(20);
    closing = server.close();
    await Promise.race([
      closing,
      delay(750, undefined, { signal: deadline.signal }).then(() => {
        throw new Error('fake API close waited for an unfinished TLS handshake');
      }),
    ]);
  } finally {
    deadline.abort();
    peer.destroy();
    await (closing ?? server.close());
  }
});
