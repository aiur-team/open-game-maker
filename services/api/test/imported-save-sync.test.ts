import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';

import { packImportedSave, unpackImportedSave } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { SaveClient } from '../../../packages/sdk/src/saves/client.js';
import type { LocalSaveCopy, Outbox, OutboxEntry } from '../../../packages/sdk/src/saves/outbox.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  a: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  b: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
};

function expectSameBytes(actual: Uint8Array | undefined, expected: Uint8Array): void {
  if (!actual) throw new Error('expected binary save data');
  expect(Buffer.compare(actual, expected)).toBe(0);
}

class MemoryOutbox {
  entries = new Map<string, OutboxEntry>();
  copies = new Map<string, LocalSaveCopy>();
  async enqueue(entry: OutboxEntry) {
    this.entries.set(entry.key, structuredClone(entry));
  }
  async reschedule(key: string, nextAttemptAt: number, incrementAttempts = false) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.nextAttemptAt = nextAttemptAt;
    entry.attempts += Number(incrementAttempts);
    return true;
  }
  async queue(entry: OutboxEntry) {
    const prior = (await this.pending()).filter((candidate) => candidate.slotId === entry.slotId).at(-1);
    if (prior && prior.writerId === entry.writerId && prior.headers['if-match'] === entry.headers['if-match'])
      entry.predecessorKey = prior.key;
    await this.enqueue(entry);
    return { prior: prior !== undefined };
  }
  async pending() {
    return [...this.entries.values()].sort((a, b) => a.createdAt - b.createdAt).map((entry) => structuredClone(entry));
  }
  async getPending(key: string) {
    const entry = this.entries.get(key);
    return entry && structuredClone(entry);
  }
  async successors(key: string) {
    return (await this.pending()).filter((entry) => entry.predecessorKey === key);
  }
  async acknowledge(entry: OutboxEntry, revision: number) {
    for (const next of await this.successors(entry.key)) {
      next.headers['if-match'] = String(revision);
      if (next.headers['x-save-reason'] === 'migration') next.headers['x-save-migrated-from'] = String(revision);
      delete next.predecessorKey;
      await this.enqueue(next);
    }
    await this.remove(entry.key);
  }
  async recordConflict(key: string, copy: LocalSaveCopy) {
    const entry = this.entries.get(key);
    if (!entry || entry.headers['if-match'] !== copy.headers['if-match']) return false;
    await this.keepLocalCopy(copy);
    await this.remove(key);
    return true;
  }
  async remove(key: string) {
    this.entries.delete(key);
  }
  async keepLocalCopy(copy: LocalSaveCopy) {
    this.copies.set(copy.key, structuredClone(copy));
  }
  async localCopies() {
    return [...this.copies.values()].map((copy) => structuredClone(copy));
  }
  close() {}
}

it('moves native files between devices, survives an offline reopen, and preserves a stale conflict', async () => {
  const deps = makeDeps();
  const user: TestUser = {
    kind: 'user',
    userId: ids.user,
    email: 'player@example.test',
    platformRole: 'none',
    capability: 'player',
  };
  installUsers(deps, [user]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Imported save',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-11-02T16:00:00.000Z',
    })
    .run();
  const { app } = await makeApp(deps);
  let online = false;
  const fetcher: typeof globalThis.fetch = async (path, init = {}) => {
    if (!online) throw new TypeError('offline');
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(asUser(ids.user))) headers.set(name, value);
    const response = await app.request(String(path), { ...init, headers });
    if (response.headers.get('content-encoding') !== 'gzip' || !response.body) return response;
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), {
      status: response.status,
      headers: response.headers,
    });
  };
  const box = new MemoryOutbox();
  const makeClient = (deviceId: string, outbox: MemoryOutbox) =>
    new SaveClient<Uint8Array>({
      baseUrl: '/api/v1',
      userId: ids.user,
      gameId: ids.game,
      deviceId,
      tabId: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      branchId: ids.branch,
      buildId: ids.build,
      outbox: outbox as unknown as Outbox,
      fetch: fetcher,
      onlineTarget: new EventTarget(),
    });
  const compatibility = {
    upstream: 'u1',
    engine: 'e1',
    game: 'g1',
    mods: [],
    shim: 's1',
    format: 'f1',
    namespace: 'main',
  };
  const file = new Uint8Array(randomBytes(600 * 1024));
  const data = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility,
    files: [{ path: 'world.bin', bytes: file }],
  });
  const beforeClose = makeClient(ids.a, box);
  expect((await beforeClose.put('auto', { saveSchemaVersion: 1, data, reason: 'checkpoint' })).state).toBe('queued');
  beforeClose.dispose();
  const deviceA = makeClient(ids.a, box);
  expectSameBytes((await deviceA.loadLocal('auto'))?.save.data, data);
  online = true;
  await deviceA.lease();
  const deviceB = makeClient(ids.b, new MemoryOutbox());
  const loaded = await deviceB.load('auto', { schema: 1 });
  expect(loaded.status).toBe('ok');
  if (loaded.status !== 'ok') throw new Error('expected saved world');
  expectSameBytes((await unpackImportedSave(loaded.save.data)).files[0]?.bytes, file);
  deviceB.adoptRevision('auto', loaded.revision);
  await deviceB.lease(true);
  const changed = await packImportedSave({
    saveSchemaVersion: 1,
    compatibility,
    files: [{ path: 'world.bin', bytes: new Uint8Array([8, 9]) }],
  });
  expect((await deviceB.put('auto', { saveSchemaVersion: 1, data: changed, reason: 'checkpoint' })).state).toBe(
    'saved_cloud',
  );
  await deviceA.lease(true);
  expect((await deviceA.put('auto', { saveSchemaVersion: 1, data, reason: 'checkpoint' }, { ifMatch: 1 })).state).toBe(
    'conflict',
  );
  expect(await box.localCopies()).toHaveLength(1);
  const cloud = await deviceB.load('auto', { schema: 1 });
  expect(cloud.status === 'ok' && cloud.save.data).toEqual(changed);
  const retained = await deviceB.loadRevision('auto', 1);
  expectSameBytes((await unpackImportedSave(retained.data)).files[0]?.bytes, file);
  deviceA.dispose();
  deviceB.dispose();
});
