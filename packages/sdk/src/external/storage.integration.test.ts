import { envelope, gameManifestSchema, gameToHostSchema, type Envelope, type SaveData } from '@ogm/contracts';
import { openHostBridge } from '@ogm/iframe-bridge';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import { bootExternalGame, createExternalStorage, type EmptyDesign, type ExternalGameEditor } from './index.js';
import { makeMemfs, storageConfig } from './storage/test-fixture.js';
import { bridgeWindows } from './boot-integration-fixture.js';

const incoming = z.union([
  envelope('hello', z.looseObject({ protocol: z.number().int().min(1), manifest: gameManifestSchema })),
  gameToHostSchema,
]);
const cleanup: (() => void)[] = [];

afterEach(() => {
  for (const stop of cleanup.splice(0).reverse()) stop();
  vi.unstubAllGlobals();
});

function request<T>(operation: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    operation.addEventListener('success', () => resolve(operation.result), { once: true });
    operation.addEventListener('error', () => reject(operation.error), { once: true });
  });
}

async function savedNativeData() {
  const storage = createExternalStorage(storageConfig);
  cleanup.push(storage.dispose);
  const fs = makeMemfs();
  storage.attachMemfs(fs);
  fs.writeFile('/home/player/profile.dat', Uint8Array.of(1, 2, 3));
  storage.localStorage!.setItem('save', '42');
  storage.localStorage!.setItem('scratch', 'volatile');
  const db = await request(storage.indexedDB!.open('progress', 2));
  await request(db.transaction('players', 'readwrite').objectStore('players').put(7, 'hero'));
  return storage.capture();
}

async function launch(editor?: ExternalGameEditor<EmptyDesign>) {
  const { hostWindow, gameWindow } = bridgeWindows();
  cleanup.push(
    () => hostWindow.close(),
    () => gameWindow.close(),
  );
  const messages: Envelope<string, unknown>[] = [];
  vi.stubGlobal('window', hostWindow);
  const host = openHostBridge({ contentWindow: gameWindow } as unknown as HTMLIFrameElement, {
    gameOrigin: 'https://games.test',
    validate: (raw) => {
      const parsed = incoming.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },
    onMessage: (message) => messages.push(message),
    hello: {
      v: 1,
      id: 'storage-hello',
      t: 'hello',
      payload: { protocol: 1, capabilities: [], mode: 'play', build: 'test', playerIndex: 0, startupHold: true },
    },
  });
  cleanup.push(() => host.close());
  vi.stubGlobal('window', gameWindow);
  vi.stubGlobal('Event', gameWindow.Event);
  vi.stubGlobal('CustomEvent', gameWindow.CustomEvent);
  const nativeLocalStorage = gameWindow.localStorage;
  const storageBeforeFirstTick: unknown[] = [];
  const checkpoint = vi.fn();
  let engineStorage: Storage | undefined;
  const pause = vi.fn();
  const resume = vi.fn();
  const runtime = await bootExternalGame({
    manifest: { ...createCounterGame().module.manifest, inputs: { actions: {} }, saves: true, manualSaveSlots: true },
    build: 'test',
    hostOrigin: 'https://app.test',
    adapter: {
      ...(editor ? { editor } : {}),
      storage: { config: storageConfig, beforeCapture: checkpoint },
      async start(context) {
        engineStorage = context.storage!.localStorage!;
        const fs = makeMemfs();
        context.storage!.attachMemfs(fs);
        const db = await request(context.storage!.indexedDB!.open('progress', 2));
        const hero = await request(db.transaction('players').objectStore('players').get('hero'));
        let bytes: Uint8Array | undefined;
        if (context.storage!.localStorage!.getItem('save') !== null) bytes = fs.readFile('/home/player/profile.dat');
        storageBeforeFirstTick.push({
          save: engineStorage.getItem('save'),
          hero,
          bytes: bytes && [...bytes],
        });
        context.firstFrame();
      },
      pause,
      resume,
      dispose() {},
      input: { bindings: {}, disableNativeReaders: () => () => {}, release() {} },
      state: () => ({ tick: storageBeforeFirstTick.length }),
    },
  });
  cleanup.push(() => runtime.dispose());
  await host.ready;
  const ready = await vi.waitFor(() => {
    const message = messages.find(({ t }) => t === 'ready');
    expect(message).toBeTruthy();
    return message!;
  });
  expect(ready.payload).toMatchObject({
    startupHold: true,
    manifest: {
      saves: true,
      manualSaveSlots: false,
      saveSchema: 1,
      asyncSaves: true,
      importedSave: storageConfig.compatibility,
      capabilities: expect.arrayContaining(['external-state-probe']),
    },
  });
  return {
    host,
    gameWindow,
    nativeLocalStorage,
    messages,
    storageBeforeFirstTick,
    checkpoint,
    pause,
    resume,
    runtime,
    engine: () => engineStorage!,
  };
}

it('waits for the real binary restore before exposing three native backends to the first engine tick', async () => {
  const snapshot = await savedNativeData();
  const { host, gameWindow, nativeLocalStorage, messages, storageBeforeFirstTick, checkpoint, runtime, engine } =
    await launch();
  expect(storageBeforeFirstTick).toEqual([]);
  expect(gameWindow.localStorage).toBe(nativeLocalStorage);
  const reply = await host.request<Envelope<string, { save: SaveData<Uint8Array> }>>({
    v: 1,
    id: 'restore-native',
    t: 'save.restore',
    payload: snapshot,
  });
  expect(reply.t).toBe('save.restored');
  expect(Array.from(reply.payload.save.data)).toEqual(Array.from(snapshot.data));
  expect(storageBeforeFirstTick).toEqual([]);
  host.send({ v: 1, id: 'resume-native', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(messages.filter(({ t }) => t === 'load.frame')).toHaveLength(1));
  expect(storageBeforeFirstTick).toEqual([{ save: '42', hero: 7, bytes: [1, 2, 3] }]);
  expect(engine().getItem('scratch')).toBeNull();
  engine().setItem('save', '43');
  const capture = await host.request<Envelope<string, { save: SaveData<Uint8Array> }>>({
    v: 1,
    id: 'capture-native',
    t: 'save.capture',
    payload: {},
  });
  expect(capture.t).toBe('save.captured');
  expect(checkpoint).toHaveBeenCalledOnce();
  const next = createExternalStorage(storageConfig);
  cleanup.push(next.dispose);
  await next.restore(capture.payload.save);
  expect(next.localStorage!.getItem('save')).toBe('43');
  runtime.dispose();
  expect(gameWindow.localStorage).toBe(nativeLocalStorage);
  expect(nativeLocalStorage.getItem('save')).toBeNull();
});

/** An editor that only changes the running game, as the LÖVE preset's does. */
function liveEditor(): ExternalGameEditor<EmptyDesign> {
  return {
    manifest: createCounterGame().module.manifest,
    designSchema: z.any(),
    controls: [],
    mount: () => ({ applyDesign: () => 'live', pause() {}, resume() {}, dispose() {} }),
  };
}

async function capture(host: Awaited<ReturnType<typeof launch>>['host']) {
  const reply = await host.request<Envelope<string, { save: SaveData<Uint8Array> }>>({
    v: 1,
    id: 'capture-edited',
    t: 'save.capture',
    payload: {},
  });
  expect(reply.t).toBe('save.captured');
  return reply.payload.save;
}

it('keeps a file save across a reload beside an editor without serialize', async () => {
  const first = await launch(liveEditor());
  await first.host.request({ v: 1, id: 'restore-first', t: 'save.restore', payload: await savedNativeData() });
  first.host.send({ v: 1, id: 'resume-first', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(first.storageBeforeFirstTick).toHaveLength(1));
  first.engine().setItem('save', '99');
  await first.host.request({
    v: 1,
    id: 'design-before-save',
    t: 'design.apply',
    payload: { rev: 1, doc: {}, patches: [] },
  });
  const saved = await capture(first.host);
  first.runtime.dispose();
  const second = await launch(liveEditor());
  const restored = await second.host.request({ v: 1, id: 'restore-second', t: 'save.restore', payload: saved });
  expect(restored.t).toBe('save.restored');
  second.host.send({ v: 1, id: 'resume-second', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(second.storageBeforeFirstTick).toEqual([{ save: '99', hero: 7, bytes: [1, 2, 3] }]));
});

it('can release a fresh adapter after a failed restore without adopting native bytes', async () => {
  const snapshot = await savedNativeData();
  const corrupt = new Uint8Array(snapshot.data);
  corrupt[corrupt.length - 1] ^= 1;
  const { host, messages, storageBeforeFirstTick } = await launch();
  const reply = await host.request<Envelope<string, { code: string }>>({
    v: 1,
    id: 'restore-corrupt',
    t: 'save.restore',
    payload: { saveSchemaVersion: 1, data: corrupt },
  });
  expect(reply.t).toBe('error');
  expect(reply.payload.code).toBe('save_restore_failed');
  expect(storageBeforeFirstTick).toEqual([]);
  host.send({ v: 1, id: 'resume-empty', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(messages.filter(({ t }) => t === 'load.frame')).toHaveLength(1));
  expect(storageBeforeFirstTick).toEqual([{ save: null, hero: undefined, bytes: undefined }]);
});

it('acknowledges design updates for an uneditable game during a native save capture', async () => {
  const { host, messages, checkpoint } = await launch();
  host.send({ v: 1, id: 'resume-design', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(messages.some(({ t }) => t === 'load.frame')).toBe(true));

  let releaseCapture!: () => void;
  const holdCapture = new Promise<void>((resolve) => {
    releaseCapture = resolve;
  });
  checkpoint.mockReturnValueOnce(holdCapture);
  const capture = host.request({ v: 1, id: 'capture-while-designing', t: 'save.capture', payload: {} });
  try {
    await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
    const design = await host.request({
      v: 1,
      id: 'design-during-capture',
      t: 'design.apply',
      payload: { rev: 1, doc: { schemaVersion: 1, globals: {}, entities: {} }, patches: [] },
    });
    expect(design).toMatchObject({ t: 'design.applied', payload: { rev: 1, result: 'live' } });
  } finally {
    releaseCapture();
    await capture;
  }
});

it('reports simulation state without serializing scoped saves into diagnostic or rewind history', async () => {
  const { host, messages, runtime } = await launch();
  expect(runtime.instance.serialize().data).toBeInstanceOf(Uint8Array);
  const serialize = vi.spyOn(runtime.instance, 'serialize');
  expect(runtime.hooks.renderGameToText()).toMatchObject({ state: null, stateUnavailable: true });

  host.send({ v: 1, id: 'resume-probe', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(messages.some(({ t }) => t === 'load.frame')).toBe(true));
  expect(runtime.hooks.renderGameToText().stateUnavailable).toBeUndefined();
  runtime.hooks.advanceTime(2_000);
  expect(runtime.clock.tick).toBeGreaterThanOrEqual(60);
  const reply = await host.request({
    v: 1,
    id: 'read-probe',
    t: 'test.renderGameToText',
    payload: {},
  });
  expect(reply).toMatchObject({ t: 'test.result', payload: { ok: true, value: { state: { tick: 1 } } } });
  expect(serialize).not.toHaveBeenCalled();
});

it('rejects conflicting save manifest declarations before starting any engine', async () => {
  const adapter = {
    storage: { config: storageConfig },
    start: vi.fn(),
    pause() {},
    resume() {},
    dispose() {},
    input: { bindings: {}, disableNativeReaders: () => () => {}, release() {} },
  };
  const manifest = createCounterGame().module.manifest;
  await expect(bootExternalGame({ manifest: { ...manifest, saveSchema: 2 }, adapter, build: 'test' })).rejects.toThrow(
    /manifest schema/i,
  );
  await expect(
    bootExternalGame({
      manifest: { ...manifest, importedSave: { ...storageConfig.compatibility, namespace: 'foreign' } },
      adapter,
      build: 'test',
    }),
  ).rejects.toThrow(/manifest compatibility/i);
  expect(adapter.start).not.toHaveBeenCalled();
});

it('declines a same-frame restore before mutating the running state or blocking its next capture', async () => {
  const snapshot = await savedNativeData();
  const { host, messages, pause, resume, checkpoint, engine, runtime } = await launch();
  host.send({ v: 1, id: 'boot-empty', t: 'lifecycle.resume', payload: {} });
  await vi.waitFor(() => expect(messages.some(({ t }) => t === 'load.frame')).toBe(true));
  engine().setItem('save', 'running');
  const rejected = await host.request<Envelope<string, { code: string }>>({
    v: 1,
    id: 'live-restore',
    t: 'save.restore',
    payload: snapshot,
  });
  expect(rejected.t).toBe('error');
  expect(rejected.payload.code).toBe('save_unsupported');
  expect(engine().getItem('save')).toBe('running');
  expect(pause).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  // This game can still checkpoint after declining the request before the save machine enters its restore hold.
  const frameStorage = createExternalStorage(storageConfig);
  cleanup.push(frameStorage.dispose);
  runtime.host.events.emit('checkpoint', { reason: 'test' });
  const captured = await vi.waitFor(() => {
    const packet = messages.find(({ t }) => t === 'save.write');
    expect(packet).toBeTruthy();
    return packet!.payload as SaveData<Uint8Array>;
  });
  await frameStorage.restore(captured);
  expect(frameStorage.localStorage!.getItem('save')).toBe('running');
  expect(checkpoint).toHaveBeenCalledOnce();
});
