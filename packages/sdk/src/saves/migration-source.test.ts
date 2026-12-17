import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox, type OutboxEntry } from './outbox.js';

const names: string[] = [];
function databaseName() {
  const name = `ogm-migration-source-${crypto.randomUUID()}`;
  names.push(name);
  return name;
}

afterEach(async () => {
  await Promise.all(names.splice(0).map((name) => Outbox.deleteDatabase(name)));
});

const scope = { userId: 'user', gameId: 'game', branchId: 'main' };
function entry(key: string): OutboxEntry {
  return {
    ...scope,
    key,
    writerId: 'writer',
    slotId: 'auto',
    headers: { 'if-match': '5', 'x-save-user': 'user', 'x-save-branch': 'main' },
    body: new Uint8Array([1]),
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
  };
}

describe('migration sources', () => {
  it('uses an explicit older source when advancing the known cloud head', async () => {
    const outbox = await Outbox.open(databaseName());
    const fetch = vi.fn(async () => {
      throw new TypeError('offline');
    });
    const client = new SaveClient({
      ...scope,
      baseUrl: 'https://example.test/api/v1',
      deviceId: 'device',
      tabId: 'tab',
      buildId: 'build',
      outbox,
      fetch,
      onlineTarget: new EventTarget(),
      encode: async () => new Uint8Array([1]),
    });
    try {
      client.adoptRevision('auto', 5);
      await client.put(
        'auto',
        { saveSchemaVersion: 2, data: {}, reason: 'migration' },
        { ifMatch: 5, migratedFromRevision: 1, advanceOwnHead: true },
      );
      expect((await outbox.pending(scope))[0]?.migrationSourceFixed).toBe(true);
      expect(fetch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ headers: expect.objectContaining({ 'if-match': '5', 'x-save-migrated-from': '1' }) }),
      );
    } finally {
      client.dispose();
      outbox.close();
    }
  });

  it.each([1, 5])('preserves explicit source %i when a queued predecessor is acknowledged', async (source) => {
    const outbox = await Outbox.open(databaseName());
    const first = entry('first');
    const migration = {
      ...entry('migration'),
      predecessorKey: first.key,
      migrationSourceFixed: true,
      headers: { ...first.headers, 'x-save-reason': 'migration', 'x-save-migrated-from': String(source) },
    };
    try {
      await outbox.enqueue(first);
      await outbox.enqueue(migration);
      await outbox.acknowledge(first, 6);
      expect(await outbox.getPending(migration.key)).toMatchObject({
        headers: { 'if-match': '6', 'x-save-migrated-from': String(source) },
      });
    } finally {
      outbox.close();
    }
  });

  it.each([1, 5])('preserves explicit source %i when queuing after an acknowledgement', async (source) => {
    const outbox = await Outbox.open(databaseName());
    const first = entry('first');
    const migration = {
      ...entry('migration'),
      migrationSourceFixed: true,
      headers: { ...first.headers, 'x-save-reason': 'migration', 'x-save-migrated-from': String(source) },
    };
    try {
      await outbox.enqueue(first);
      await outbox.acknowledge(first, 6);
      await outbox.queue(migration, scope, undefined, new Set([first.key]), new Set(), true);
      expect(await outbox.getPending(migration.key)).toMatchObject({
        headers: { 'if-match': '6', 'x-save-migrated-from': String(source) },
      });
    } finally {
      outbox.close();
    }
  });
});

describe('queued migration predecessors', () => {
  it.each(['queue', 'acknowledge'] as const)('advances a migration with no fixed source during %s', async (stage) => {
    const outbox = await Outbox.open(databaseName());
    const first = entry('first');
    const migration = {
      ...entry('migration'),
      predecessorKey: first.key,
      headers: { ...first.headers, 'x-save-reason': 'migration', 'x-save-migrated-from': '5' },
    };
    try {
      await outbox.enqueue(first);
      if (stage === 'acknowledge') await outbox.enqueue(migration);
      await outbox.acknowledge(first, 6);
      if (stage === 'queue') await outbox.queue(migration, scope, undefined, new Set([first.key]), new Set(), true);
      expect(await outbox.getPending(migration.key)).toMatchObject({
        headers: { 'if-match': '6', 'x-save-migrated-from': '6' },
      });
    } finally {
      outbox.close();
    }
  });
});
