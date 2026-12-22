import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

it('preserves the restored baseline while the player visits the editor', async () => {
  const name = `save-suspend-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const fetch = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) => {
    expect((init?.headers as Record<string, string>)['if-match']).toBe('1');
    return Response.json({ headRevision: 2 }, { status: 409 });
  });
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'user',
    gameId: 'game',
    deviceId: 'device',
    tabId: 'tab',
    branchId: 'main',
    buildId: 'build',
    outbox,
    fetch,
    onlineTarget: new EventTarget(),
  });
  client.adoptRevision('auto', 1);
  client.suspend();
  client.resume();
  expect(
    await client.put(
      'auto',
      { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' },
      {
        ifMatch: 2,
        advanceOwnHead: true,
      },
    ),
  ).toEqual({ state: 'conflict', headRevision: 2 });
  expect(await client.conflictCopies('auto')).toHaveLength(1);
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('aborts an in-flight lease request while preserving the client for resume', async () => {
  const name = `save-suspend-lease-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let signal: AbortSignal | undefined;
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'user',
    gameId: 'game',
    deviceId: 'device',
    tabId: 'tab',
    branchId: 'main',
    buildId: 'build',
    outbox,
    onlineTarget: new EventTarget(),
    fetch: async (_path, init) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    },
  });
  const pending = client.lease();
  await vi.waitFor(() => expect(signal).toBeDefined());
  client.suspend();
  await expect(pending).rejects.toThrow('save request aborted');
  expect(signal?.aborted).toBe(true);
  client.resume();
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('does not start an upload if suspension happens while reading its pending entry', async () => {
  const name = `save-suspend-read-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  await outbox.enqueue({
    key: 'one',
    userId: 'user',
    gameId: 'game',
    branchId: 'main',
    slotId: 'auto',
    headers: { 'x-save-user': 'user', 'x-save-branch': 'main' },
    body: new Uint8Array([1]),
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
  });
  let started!: () => void;
  let finish!: () => void;
  const reading = new Promise<void>((resolve) => (started = resolve));
  const wait = new Promise<void>((resolve) => (finish = resolve));
  const delayed = new Proxy(outbox, {
    get(target, property) {
      if (property === 'getPending')
        return async (key: string) => {
          started();
          await wait;
          return target.getPending(key);
        };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const fetch = vi.fn();
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'user',
    gameId: 'game',
    deviceId: 'device',
    tabId: 'tab',
    branchId: 'main',
    buildId: 'build',
    outbox: delayed,
    fetch,
    onlineTarget: new EventTarget(),
  });
  const draining = client.drain(true);
  await reading;
  client.suspend();
  finish();
  await draining;
  expect(fetch).not.toHaveBeenCalled();
  client.dispose();
  await Outbox.deleteDatabase(name);
});

it('queues a direct write that reaches storage while suspended', async () => {
  const name = `save-suspend-put-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  const fetch = vi.fn(async () => Response.json({ revision: 1 }));
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'user',
    gameId: 'game',
    deviceId: 'device',
    tabId: 'tab',
    branchId: 'main',
    buildId: 'build',
    outbox,
    fetch,
    onlineTarget: new EventTarget(),
  });
  const writing = client.put('auto', { saveSchemaVersion: 1, data: { n: 1 }, reason: 'checkpoint' });
  client.suspend();
  await expect(writing).resolves.toEqual({ state: 'queued' });
  expect(fetch).not.toHaveBeenCalled();
  expect(await outbox.pending()).toHaveLength(1);

  client.resume();
  await client.drain(true);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await outbox.pending()).toEqual([]);
  client.dispose();
  await Outbox.deleteDatabase(name);
});
