import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { SaveClient } from '../../../packages/sdk/src/saves/client.js';
import type { LocalSaveCopy, Outbox, OutboxEntry } from '../../../packages/sdk/src/saves/outbox.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

/* OGM #4302: after Start over, the unreadable save stays on the server even when the first new save meets a conflict. */

const ids = {
  game: 'g_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  user: 'u_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  a: 'device_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  b: 'device_01BX5ZZKBKACTAV9WEVGEMMVRZ',
  branch: 'b_01ARZ3NDEKTSV4RRFFQ69G5FAV',
  build: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
};

/** Just enough of the device store for one slot: waiting saves, and the copies kept on a conflict. */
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
    await this.enqueue(entry);
    return { prior: false };
  }
  async pending() {
    return [...this.entries.values()].sort((a, b) => a.createdAt - b.createdAt).map((entry) => structuredClone(entry));
  }
  async getPending(key: string) {
    const entry = this.entries.get(key);
    return entry && structuredClone(entry);
  }
  async successors() {
    return [];
  }
  async acknowledge(entry: OutboxEntry) {
    this.entries.delete(entry.key);
  }
  async recordConflict(key: string, copy: LocalSaveCopy) {
    if (!this.entries.delete(key)) return false;
    this.copies.set(copy.key, structuredClone(copy));
    return true;
  }
  /** The player keeps the cloud's save: the refused copy stays on the device for recovery. */
  async acceptRecoveryCloud() {
    for (const copy of this.copies.values()) if (copy.kind === undefined) copy.kind = 'recovery';
    return true;
  }
  async localCopies() {
    return [...this.copies.values()].map((copy) => structuredClone(copy));
  }
  close() {}
}

it('keeps the save the player started over from when the first new save meets a conflict', async () => {
  const deps = makeDeps();
  installUsers(deps, [
    { kind: 'user', userId: ids.user, email: 'player@example.test', platformRole: 'none', capability: 'player' },
  ]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.user,
      title: 'Unreadable save',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-12-26T00:00:00.000Z',
    })
    .run();
  const { app } = await makeApp(deps);
  const fetcher: typeof globalThis.fetch = async (path, init = {}) => {
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(asUser(ids.user))) headers.set(name, value);
    const response = await app.request(String(path), { ...init, headers });
    if (response.headers.get('content-encoding') !== 'gzip' || !response.body) return response;
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip')), {
      status: response.status,
      headers: response.headers,
    });
  };
  const device = (deviceId: string) =>
    new SaveClient<{ at: number }>({
      baseUrl: '/api/v1',
      userId: ids.user,
      gameId: ids.game,
      deviceId,
      tabId: 'tab_01ARZ3NDEKTSV4RRFFQ69G5FAV',
      branchId: ids.branch,
      buildId: ids.build,
      outbox: new MemoryOutbox() as unknown as Outbox,
      fetch: fetcher,
      onlineTarget: new EventTarget(),
    });
  const save = (at: number) => ({ saveSchemaVersion: 1, data: { at }, reason: 'interval' as const });
  const a = device(ids.a);
  const b = device(ids.b);
  try {
    // Revision 1 is the save this device could not open.
    await a.lease(true);
    expect((await a.put('auto', save(1), { ifMatch: 0 })).state).toBe('saved_cloud');
    // Another device saves in between.
    await b.lease(true);
    expect((await b.put('auto', save(2), { ifMatch: 1 })).state).toBe('saved_cloud');

    // Start over: the first new save is refused with a conflict.
    await a.lease(true);
    a.keepRevision('auto', 1);
    expect((await a.put('auto', save(0), { ifMatch: 1 })).state).toBe('conflict');
    expect(await a.acceptRecoveryCloud('auto', save(2), 2)).toBe(true);
    expect((await a.put('auto', save(0.5))).state).toBe('saved_cloud');

    // Many more saves would prune any revision nothing keeps.
    await b.lease(true);
    for (let revision = 4; revision <= 12; revision++)
      expect((await b.put('auto', save(revision), { ifMatch: revision - 1 })).state).toBe('saved_cloud');
    expect((await b.loadRevision('auto', 1)).data).toEqual({ at: 1 });
  } finally {
    a.dispose();
    b.dispose();
  }
});
