import { PairJsonSchema, type PairClaimRequest } from '@ogm/contracts/devices';
import { DeviceSyncResponseSchema, type DeviceSyncRequest } from '@ogm/contracts/scores';
import { expect, it, vi } from 'vitest';

import {
  chainHash,
  claimPairing,
  parseOgmsync,
  pendingRecords,
  readDataTree,
  signRecord,
  syncOnce,
  writeOgmsync,
} from '../src/index.js';
import { readCursor } from '../src/cursor.js';
import type { HttpFn } from '../src/platform.js';
import { makeMemory, makeStore } from './fixture.js';

it('exports only public metadata and signed records and preserves unsupported versions on import', () => {
  const { store, platform, scope, scorePath, savePath } = makeStore();
  const score = store.appendScore({ ...scope, board: 'high', value: 42 });
  const save = store.writeSave({
    ...scope,
    slot: 'auto',
    reason: 'pause',
    data: { level: 2 },
    baseRevision: 3,
    saveSchemaVersion: 1,
  });
  const secret = platform.fs.readText('/OGM/data/device.key')!;
  platform.fs.writeAtomic('/OGM/data/credential.json', '{"deviceToken":"synthetic-private-token"}');
  const text = writeOgmsync(store);
  expect(text).not.toContain(secret);
  expect(text).not.toContain('synthetic-private-token');
  const parsed = parseOgmsync(`${text}{"v":2,"type":"score","id":"future"}\ninvalid\n`);
  expect(parsed.header).toMatchObject({ type: 'header', publicKey: store.identity.publicKey, fromSeq: 0, toSeq: 2 });
  expect(parsed.records).toEqual([score, save]);
  expect(parsed.unsupported).toMatchObject([{ v: 2, id: 'future' }]);
  expect(parsed.invalid).toHaveLength(1);

  const neverRead = () => {
    throw new Error('Secret file was read');
  };
  const selected = [scorePath, savePath, '/OGM/data/device.json', '/OGM/data/profiles.json'];
  const preview = readDataTree([
    ...selected.map((path) => ({ path: path.slice(1), text: () => platform.fs.readText(path)! })),
    { path: 'OGM/data/device.key', text: neverRead },
    { path: 'OGM/data/credential.json', text: neverRead },
    { path: 'OGM/data/game/../credentials.json', text: neverRead },
  ]);
  expect(preview.invalid).toEqual([]);
  expect(preview.records).toEqual([score, save]);
  expect(preview.header).toMatchObject({ device: store.identity.deviceId, publicKey: store.identity.publicKey });
});

it('reads a signed backup when card corruption leaves a parseable primary save', () => {
  const { store, platform, scope, savePath } = makeStore();
  const input = { ...scope, slot: 'auto', reason: 'pause', baseRevision: 0, saveSchemaVersion: 1 } as const;
  const backup = store.writeSave({ ...input, data: { level: 1 } });
  const primary = store.writeSave({ ...input, data: { level: 2 } });
  const files = [savePath, `${savePath}.bak`, '/OGM/data/device.json', '/OGM/data/profiles.json'].map((path) => ({
    path: path.slice(1),
    text: () => platform.fs.readText(path)!,
  }));
  expect(readDataTree(files).records).toEqual([primary]);

  const damagedPrimary = { ...primary, data: { level: 3 } };
  platform.fs.writeAtomic(savePath, JSON.stringify(damagedPrimary));
  const recovered = readDataTree(files);
  expect(recovered.records).toEqual([backup]);
  expect(recovered.header?.toSeq).toBe(backup.seq);
  expect(recovered.invalid).toMatchObject([{ path: savePath.slice(1) }]);

  platform.fs.writeAtomic(`${savePath}.bak`, JSON.stringify({ ...backup, data: { level: 4 } }));
  expect(readDataTree(files).records).toEqual([damagedPrimary]);
});

it('reports known records stored under the wrong game, profile, or slot', () => {
  const { store, platform, scope, scorePath, savePath } = makeStore();
  const score = store.appendScore({ ...scope, board: 'high', value: 42 });
  const save = store.writeSave({
    ...scope,
    slot: 'auto',
    reason: 'pause',
    baseRevision: 0,
    saveSchemaVersion: 1,
    data: { level: 1 },
  });
  const misplaced = [
    { path: 'OGM/data/another-game/scores.jsonl', text: `${JSON.stringify(score)}\n` },
    { path: `OGM/data/${scope.gameId}/saves/another-profile/auto.json`, text: JSON.stringify(save) },
    { path: savePath.slice(1).replace('auto.json', '1.json'), text: JSON.stringify(save) },
    { path: scorePath.slice(1), text: `${JSON.stringify(save)}\n${JSON.stringify(score)}\n` },
  ];
  const metadata = ['OGM/data/device.json', 'OGM/data/profiles.json'].map((path) => ({
    path,
    text: platform.fs.readText(`/${path}`)!,
  }));

  const parsed = readDataTree([...metadata, ...misplaced]);
  expect(parsed.records).toEqual([score]);
  expect(parsed.invalid.map(({ path }) => path)).toEqual(misplaced.map(({ path }) => path));
});

it('retries a committed batch idempotently and persists only verified progress', async () => {
  const { store, platform, scope, scorePath } = makeStore();
  const original = store.appendScore({ ...scope, board: 'high', value: 1 });
  const lines: string[] = [];
  let previous = original;
  for (let seq = 2; seq <= 1500; seq += 1) {
    const record = signRecord(
      { ...original, seq, id: `${original.device}:${seq}`, prev: chainHash(previous), value: seq },
      store.identity.signer,
    );
    lines.push(JSON.stringify(record));
    previous = record;
  }
  platform.fs.appendText(scorePath, `${lines.join('\n')}\n`);
  const installed = '/OGM/games/never-scored';
  platform.fs.mkdirp(`${installed}/build-2`);
  platform.fs.writeAtomic(`${installed}/current`, 'build-2\n');
  platform.fs.writeAtomic(`${installed}/build-2/game.json`, '{"gameId":"g-fresh"}');

  const server = new Set<string>();
  const uploaded: number[] = [];
  const http: HttpFn = async ({ method, url, body }) => {
    if (method === 'GET') {
      expect(url).toBe('https://ogm.example/api/v1/devices/me/state?games=g-device-test,g-fresh');
      return { status: 200, body: JSON.stringify({ games: [], profiles: [] }) };
    }
    const { header, records } = JSON.parse(body!) as DeviceSyncRequest;
    uploaded.push(records.length);
    const results = records.map((raw) => {
      const { id } = raw as { id: string };
      const status = server.has(id) ? 'duplicate' : 'accepted';
      server.add(id);
      return { id, status };
    });
    if (uploaded.length === 2) throw new Error('Synthetic lost response');
    return { status: 200, body: JSON.stringify({ results, syncedThrough: header.toSeq }) };
  };
  const options = { store, http, apiBase: 'https://ogm.example/api/v1', deviceToken: 'synthetic-credential' };
  expect(await syncOnce(options)).toMatchObject({
    sent: 1000,
    accepted: 500,
    errors: ['Device sync could not confirm the batch'],
  });
  expect(readCursor(platform).syncedThrough).toBe(500);
  expect(pendingRecords(store)[0]?.seq).toBe(501);
  expect(await syncOnce(options)).toMatchObject({ sent: 1000, accepted: 500, duplicates: 500, errors: [] });
  expect(uploaded).toEqual([500, 500, 500, 500]);
  expect(server.size).toBe(1500);
  expect(readCursor(platform).syncedThrough).toBe(1500);
}, 30_000);

it('keeps the current cursor on unpairing or an acknowledgement that skips the record', async () => {
  const { store, platform, scope } = makeStore();
  store.appendScore({ ...scope, board: 'high', value: 42 });
  const options = { store, apiBase: 'https://ogm.example/api/v1', deviceToken: 'synthetic-credential' };
  expect(await syncOnce({ ...options, http: async () => ({ status: 401, body: '' }) })).toMatchObject({
    unpaired: true,
  });
  expect(
    await syncOnce({ ...options, http: async () => ({ status: 200, body: '{"syncedThrough":1,"results":[]}' }) }),
  ).toMatchObject({ errors: ['Device sync could not confirm the batch'] });
  expect(readCursor(platform).syncedThrough).toBe(0);
});

it('accepts ordered identifier-free rejections and refuses a mismatched acknowledgement', async () => {
  const { store, platform, scope } = makeStore();
  const first = store.appendScore({ ...scope, board: 'high', value: 42 });
  store.appendScore({ ...scope, board: 'high', value: 43 });
  const last = store.appendScore({ ...scope, board: 'high', value: 44 });
  const acknowledgement = DeviceSyncResponseSchema.parse({
    results: [{ status: 'accepted', id: first.id }, { status: 'rejected' }, { status: 'unsupported' }],
    syncedThrough: last.seq,
  });
  const options = { store, apiBase: 'https://ogm.example/api/v1', deviceToken: 'synthetic-credential' };
  const exchange =
    (results: unknown): HttpFn =>
    async ({ method }) => ({
      status: 200,
      body: JSON.stringify(method === 'POST' ? { ...acknowledgement, results } : { games: [], profiles: [] }),
    });

  const [accepted, rejected, unsupported] = acknowledgement.results;
  for (const results of [
    [rejected, accepted, unsupported],
    [{ status: 'accepted' }, rejected, unsupported],
  ]) {
    expect(await syncOnce({ ...options, http: exchange(results) })).toMatchObject({
      errors: ['Device sync could not confirm the batch'],
    });
    expect(readCursor(platform).syncedThrough).toBe(0);
  }
  expect(await syncOnce({ ...options, http: exchange(acknowledgement.results) })).toMatchObject({
    sent: 3,
    accepted: 1,
    errors: ['Device record rejected', 'Device record version unsupported'],
  });
  expect(readCursor(platform).syncedThrough).toBe(last.seq);
  expect(pendingRecords(store)).toEqual([]);
});

const pairPayload = {
  v: 1,
  apiBase: 'https://ogm.example/api/v1',
  claimToken: `ogp1.payload.${'A'.repeat(43)}`,
  expiresAt: '2026-12-20T12:00:00.000Z',
  account: 'Test Profile',
};

function pairingFile(platform = makeMemory(), changes: Record<string, unknown> = {}) {
  const text = JSON.stringify({ ...pairPayload, ...changes });
  platform.fs.writeAtomic('/OGM/pair.json', text);
  return platform;
}

it('exchanges a pairing file once and persists the returned credential before removing it', async () => {
  const platform = pairingFile();
  const http = vi.fn<HttpFn>(async ({ url, method, headers, body }) => {
    const { deviceId, kind, publicKey } = JSON.parse(body!) as PairClaimRequest;
    expect(url).toBe('https://ogm.example/api/v1/devices/pair/claim');
    expect(method).toBe('POST');
    expect(headers.Authorization).toBeUndefined();
    expect(kind).toBe('miyoo');
    expect(publicKey).toHaveLength(43);
    return {
      status: 200,
      body: JSON.stringify({
        deviceToken: `ogd1.${deviceId}.${'A'.repeat(43)}`,
        deviceId,
        userId: 'test-user',
        displayName: 'Test Profile',
        apiBase: 'https://ogm.example/api/v1',
      }),
    };
  });
  const calls = await Promise.all([claimPairing(platform, http), claimPairing(platform, http)]);
  expect(calls.map(({ status }) => status)).toEqual(['paired', 'paired']);
  expect(http).toHaveBeenCalledTimes(1);
  expect(platform.fs.readText('/OGM/data/credential.json')).toContain('ogd1.');
  expect(platform.fs.readText('/OGM/data/device.json')).not.toContain('ogd1.');
  expect(platform.fs.readText('/OGM/pair.json')).toBeNull();
});

it('rejects a used pairing file but preserves it after a temporary failure', async () => {
  const platform = pairingFile();
  const original = platform.fs.readText('/OGM/pair.json');
  expect(await claimPairing(platform, async () => ({ status: 503, body: '' }))).toEqual({ status: 'retry' });
  expect(platform.fs.readText('/OGM/pair.json')).toBe(original);
  expect(await claimPairing(platform, async () => ({ status: 409, body: '' }))).toEqual({
    status: 'rejected',
    reason: 'claim_token_used',
  });
  expect(platform.fs.readText('/OGM/pair.json')).toBeNull();
  expect(platform.fs.readText('/OGM/pair.rejected.json')).toBe(original);
  expect(platform.fs.readText('/OGM/data/credential.json')).toBeNull();
});

it('fits substantial saves inside the exact server byte cap and refreshes only 64 games per request', async () => {
  const { store, platform, scope } = makeStore();
  const slots = ['auto', '1', '2', '3'] as const;
  for (let index = 0; index < 33; index += 1) {
    store.writeSave({
      ...scope,
      gameId: `g-large-${Math.floor(index / 4)}`,
      slot: slots[index % slots.length]!,
      reason: 'pause',
      data: 'é'.repeat(32_767),
      baseRevision: 0,
      saveSchemaVersion: 1,
    });
  }
  for (let index = 0; index < 65; index += 1) {
    const id = `g-installed-${String(index).padStart(2, '0')}`;
    const root = `/OGM/games/${id}`;
    platform.fs.mkdirp(`${root}/build-1`);
    platform.fs.writeAtomic(`${root}/current`, 'build-1');
    platform.fs.writeAtomic(`${root}/build-1/game.json`, JSON.stringify({ gameId: id }));
  }
  const batches: number[] = [];
  const statePages: number[] = [];
  const testProfile = { profileId: scope.profileId, name: 'Player 1', userId: null };
  const http: HttpFn = async ({ method, url, body }) => {
    if (method === 'POST') {
      if (Buffer.byteLength(body!) > 2 * 1024 * 1024) return { status: 413, body: '' };
      const { header, records } = JSON.parse(body!) as DeviceSyncRequest;
      batches.push(records.length);
      const results = records.map((record) => ({ id: (record as { id: string }).id, status: 'save_applied' }));
      return { status: 200, body: JSON.stringify({ results, syncedThrough: header.toSeq }) };
    }
    const ids = new URL(url).searchParams.get('games')!.split(',');
    if (ids.length > 64) return { status: 422, body: '' };
    statePages.push(ids.length);
    const games = ids.map((gameId) => ({
      gameId,
      latestReleaseId: null,
      updateUrl: null,
      saves: [],
      bests: [{ player: 'Player 1', board: 'high', value: 10 }],
    }));
    return { status: 200, body: JSON.stringify({ games, profiles: [testProfile] }) };
  };

  const result = await syncOnce({
    store,
    http,
    apiBase: 'https://ogm.example/api/v1',
    deviceToken: 'synthetic-credential',
  });
  expect(result).toMatchObject({ sent: 33, accepted: 33, errors: [] });
  expect(batches).toEqual([31, 2]);
  expect(statePages).toEqual([64, 10]);
  expect(readCursor(platform)).toMatchObject({ syncedThrough: 33, profiles: [testProfile] });
  expect(readCursor(platform).bests).toHaveLength(74);
});

it.each([
  { claimToken: 'junk' },
  { expiresAt: '2026-02-30T12:00:00Z' },
  { account: '' },
  { account: 'a'.repeat(81) },
  { extra: true },
])('rejects invalid pairing metadata without submitting the token %#', async (changes) => {
  const platform = pairingFile(makeMemory(), changes);
  const http = vi.fn<HttpFn>();
  expect(PairJsonSchema.safeParse({ ...pairPayload, ...changes }).success).toBe(false);
  expect(await claimPairing(platform, http)).toEqual({ status: 'rejected', reason: 'claim_token_invalid' });
  expect(http).not.toHaveBeenCalled();
  expect(platform.fs.readText('/OGM/pair.json')).toBeNull();
});

it.each([false, true])(
  'recovers a committed credential and preserves a new claim when present (%s)',
  async (replacement) => {
    const { platform } = makeStore();
    pairingFile(platform);
    const http = vi.fn<HttpFn>(async ({ body }) => {
      const { deviceId } = JSON.parse(body!) as PairClaimRequest;
      return {
        status: 200,
        body: JSON.stringify({
          deviceToken: `ogd1.${deviceId}.${'A'.repeat(43)}`,
          deviceId,
          userId: 'test-user',
          displayName: 'Test Profile',
          apiBase: pairPayload.apiBase,
        }),
      };
    });
    const writer = platform.fs.writeAtomic.bind(platform.fs);
    const cut = vi.spyOn(platform.fs, 'writeAtomic').mockImplementation((path, data, options) => {
      if (path.endsWith('/device.json')) throw new Error('Synthetic interrupted metadata write');
      writer(path, data, options);
    });
    await expect(claimPairing(platform, http)).rejects.toThrow('Synthetic interrupted metadata write');
    cut.mockRestore();
    expect(platform.fs.readText('/OGM/data/credential.json')).toContain('pendingClaim');
    expect(platform.fs.readText('/OGM/pair.json')).toBeTruthy();

    if (replacement) pairingFile(platform, { claimToken: `ogp1.replacement.${'A'.repeat(43)}` });
    const pending = platform.fs.readText('/OGM/pair.json');
    expect(await claimPairing(platform, http)).toMatchObject({ status: 'paired' });
    expect(http).toHaveBeenCalledTimes(1);
    expect(platform.fs.readText('/OGM/pair.json')).toBe(replacement ? pending : null);
  },
);
