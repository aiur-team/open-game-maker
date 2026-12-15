import 'fake-indexeddb/auto';
import { packImportedSave } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';

import { SaveClient } from './client.js';
import { Outbox } from './outbox.js';

it.each(['request', 'body'] as const)('bounds a stalled retained-revision %s', async (stall) => {
  const name = `save-revision-deadline-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  vi.useFakeTimers();
  try {
    const client = new SaveClient({
      baseUrl: '/api/v1',
      userId: 'u_one',
      gameId: 'g_one',
      deviceId: 'device_one',
      tabId: 'tab_one',
      branchId: 'main',
      buildId: 'build_one',
      outbox,
      onlineTarget: new EventTarget(),
      requestTimeoutMs: 20,
      fetch: async () =>
        stall === 'request'
          ? new Promise<Response>(() => undefined)
          : new Response(new ReadableStream({ start: () => undefined })),
    });
    const outcome = client.loadRevision('auto', 1).then(
      () => 'resolved',
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(30);
    expect(await Promise.race([outcome, Promise.resolve('pending')])).toBe('save request timed out');
    client.dispose();
  } finally {
    vi.useRealTimers();
    outbox.close();
    await Outbox.deleteDatabase(name);
  }
});

it.each([
  ['list', 'request', 'timeout'],
  ['list', 'body', 'timeout'],
  ['head', 'request', 'timeout'],
  ['head', 'body', 'timeout'],
  ['head', 'body', 'dispose'],
] as const)('interrupts a stalled current save %s %s on %s', async (stage, stall, interrupt) => {
  const name = `save-head-deadline-${crypto.randomUUID()}`;
  const outbox = await Outbox.open(name);
  let notifyStarted!: (signal: AbortSignal | undefined) => void;
  const started = new Promise<AbortSignal | undefined>((resolve) => {
    notifyStarted = resolve;
  });
  const client = new SaveClient({
    baseUrl: '/api/v1',
    userId: 'u_one',
    gameId: 'g_one',
    deviceId: 'device_one',
    tabId: 'tab_one',
    branchId: 'main',
    buildId: 'build_one',
    outbox,
    onlineTarget: new EventTarget(),
    requestTimeoutMs: 20,
    fetch: async (path, init) => {
      if (stage === 'head' && String(path).includes('?schema=')) {
        return Response.json({ slots: [{ slotId: 'auto', headRevision: 1, status: 'ok', olderCompatible: [] }] });
      }
      notifyStarted(init?.signal ?? undefined);
      if (stall === 'request') return new Promise<Response>(() => undefined);
      return new Response(new ReadableStream({ start: () => undefined }));
    },
  });
  vi.useFakeTimers();
  try {
    let outcome = 'pending';
    void client.load('auto', { schema: 1 }).then(
      () => (outcome = 'resolved'),
      (error: Error) => (outcome = error.message),
    );
    const signal = await started;
    if (interrupt === 'dispose') client.dispose();
    await vi.advanceTimersByTimeAsync(interrupt === 'timeout' ? 30 : 0);
    expect(outcome).toBe(`save request ${interrupt === 'timeout' ? 'timed out' : 'aborted'}`);
    expect(signal?.aborted).toBe(true);
  } finally {
    client.dispose();
    vi.useRealTimers();
    outbox.close();
    await Outbox.deleteDatabase(name);
  }
});

it.each(['upload', 'retained revision'] as const)(
  'allows an imported %s to finish after the JSON deadline',
  async (kind) => {
    const data = await packImportedSave({
      saveSchemaVersion: 1,
      compatibility: {
        upstream: 'u1',
        engine: 'e1',
        game: 'g1',
        mods: [],
        shim: 's1',
        format: 'f1',
        namespace: 'main',
      },
      files: [{ path: 'save.dat', bytes: new Uint8Array([1, 2, 3]) }],
    });
    const name = `save-transfer-deadline-${crypto.randomUUID()}`;
    const outbox = await Outbox.open(name);
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const client = new SaveClient<Uint8Array>({
      baseUrl: '/api/v1',
      userId: 'u_one',
      gameId: 'g_one',
      deviceId: 'device_one',
      tabId: 'tab_one',
      branchId: 'main',
      buildId: 'build_one',
      outbox,
      onlineTarget: new EventTarget(),
      fetch: async (_path, init) => {
        markStarted();
        await new Promise<void>((resolve) => setTimeout(resolve, 20_000));
        return init?.method === 'PUT'
          ? Response.json({ revision: 2 })
          : new Response(new Uint8Array(data).buffer, {
              headers: { 'x-save-format': 'ogm-imported-v1', 'x-save-schema': '1' },
            });
      },
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const outcome = (
        kind === 'upload'
          ? client.put('auto', { saveSchemaVersion: 1, data, reason: 'checkpoint' })
          : client.loadRevision('auto', 1)
      ).catch((error: unknown) => error);
      await started;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await outcome).toEqual(
        kind === 'upload' ? { state: 'saved_cloud', revision: 2 } : { saveSchemaVersion: 1, data },
      );
    } finally {
      client.dispose();
      vi.useRealTimers();
      outbox.close();
      await Outbox.deleteDatabase(name);
    }
  },
);
