import { afterEach, expect, it, vi } from 'vitest';
import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SceneDoc } from '@ogm/contracts/browser';

const hash = 'a'.repeat(64);
const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api, apiFetch: vi.fn(), sse: vi.fn(), ApiError: class extends Error {} }));
import { mountGameFrame } from './frame';
import { LOAD_SILENCE_MS } from './load-watchdog';
import { FrameSceneWork } from './frame-scenes';
import { saveEditorScene } from './api';

afterEach(() => {
  api.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('keeps the frame loading while the bridge reports scene startup progress', () => {
  vi.useFakeTimers();
  let frameOptions!: GameFrameOptions;
  const onLoadStalled = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    onLoadStalled,
    create: (options) => {
      frameOptions = options;
      return {
        bridge: { dropped: 0 },
        on: () => vi.fn(),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send: vi.fn(),
        dispose: vi.fn(),
      };
    },
  });
  frameOptions.onLoad?.({ t: 'load.progress', payload: { phase: 'ready', loaded: 5, total: 10, cachedBytes: 2 } });
  vi.advanceTimersByTime(15_000);
  frameOptions.onSceneStartupProgress?.();
  vi.advanceTimersByTime(15_000);
  frameOptions.onSceneStartupProgress?.();
  vi.advanceTimersByTime(LOAD_SILENCE_MS - 1);
  expect(controller.state()).toMatchObject({ bridgeState: 'connecting', load: { loaded: 5, done: false } });
  expect(onLoadStalled).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: 'load-stalled' });
  expect(onLoadStalled).toHaveBeenCalledWith(expect.objectContaining({ fetchedBytes: 3, cachedBytes: 2 }));
  controller.dispose();
});

it("opens a scene with the creator's values, and hears why the game keeps it out of its pool", async () => {
  let frameOptions!: GameFrameOptions;
  const loadScene = vi.fn(async () => 'door not connected');
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'edit',
    design: { rev: 0, doc: {} as DesignDoc },
    create: (options) => {
      frameOptions = options;
      const frame = { on: () => vi.fn(), setMode: vi.fn(), setSettings: vi.fn(), send: vi.fn(), dispose: vi.fn() };
      return { ...frame, bridge: { dropped: 0 }, loadScene };
    },
  });
  expect(frameOptions.capabilities).toEqual(expect.arrayContaining(['scenes', 'scenes.fields']));
  frameOptions.onReady!({ inputs: {} } as GameManifest, [], false, false, true, true);
  expect(controller.state()).toMatchObject({ bridgeState: 'ready', sceneLoading: true, sceneTry: true });
  const opening = { rev: 3, doc: { scene: 'room' } as SceneDoc, fields: { chance: 35 }, try: true as const };
  await expect(controller.loadScene!(opening)).resolves.toBe('door not connected');
  expect(loadScene).toHaveBeenCalledExactlyOnceWith(opening);
  controller.dispose();
});

it("gives the creator's values only to a game that asked for them", async () => {
  const listeners = new Map<string, (payload: never) => void>();
  const send = vi.fn();
  const stop = new FrameSceneWork({ gameId: 'game', buildId: 'build' }).start({
    on: ((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return () => listeners.delete(type);
    }) as never,
    send,
  });
  /* An older game drops a list that holds a key it doesn't know. */
  api.mockResolvedValueOnce({ scenes: [{ scene: 'room', rev: 3, hash }] });
  listeners.get('scenes.request')!({ requestId: 'older', kind: 'list' } as never);
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(api).toHaveBeenLastCalledWith('/games/game/scenes?build=build', expect.anything());

  const scenes = [{ scene: 'room', rev: 3, hash, fields: { chance: 35 } }];
  api.mockResolvedValueOnce({ scenes });
  listeners.get('scenes.request')!({ requestId: 'values', kind: 'list', fields: true } as never);
  await vi.waitFor(() =>
    expect(send).toHaveBeenLastCalledWith('scenes.result', { requestId: 'values', ok: true, kind: 'list', scenes }),
  );
  expect(api).toHaveBeenLastCalledWith('/games/game/scenes?build=build&fields=1', expect.anything());
  stop();
});

it('forwards scene requests for the mounted game and returns unavailable reads', async () => {
  const listeners = new Map<string, (payload: never) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return () => listeners.delete(type);
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
  });
  api.mockResolvedValueOnce({ scenes: [{ scene: 'room', rev: 3, hash }], grant: 'opaque-grant' });
  listeners.get('scenes.request')!({ requestId: 'one', kind: 'list' } as never);
  await vi.waitFor(() =>
    expect(frame.send).toHaveBeenCalledWith('scenes.result', {
      requestId: 'one',
      ok: true,
      kind: 'list',
      scenes: [{ scene: 'room', rev: 3, hash }],
    }),
  );
  expect(api.mock.calls[0]?.[0]).toBe('/games/game/scenes?build=build');
  api.mockRejectedValueOnce(new Error('missing'));
  listeners.get('scenes.request')!({ requestId: 'two', kind: 'read', ref: { scene: 'room', rev: 3, hash } } as never);
  await vi.waitFor(() => expect(frame.send).toHaveBeenCalledWith('scenes.result', { requestId: 'two', ok: false }));
  expect(api.mock.calls[1]?.[0]).toBe(`/games/game/scenes/room?build=build&rev=3&hash=${hash}`);
  expect(api.mock.calls[1]?.[1]).toMatchObject({
    headers: { 'x-ogm-scene-grant': 'opaque-grant' },
    maxResponseBytes: expect.any(Number),
  });
  const release: ((value: { scenes: never[] }) => void)[] = [];
  api.mockImplementation(() => new Promise((resolve) => release.push(resolve)));
  for (let index = 0; index < 9; index++) {
    listeners.get('scenes.request')!({ requestId: `busy-${index}`, kind: 'list' } as never);
  }
  expect(frame.send).toHaveBeenCalledWith('scenes.result', { requestId: 'busy-8', ok: false });
  expect(api).toHaveBeenCalledTimes(6);
  release.slice().forEach((resolve) => resolve({ scenes: [] }));
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(10));
  release.slice(4).forEach((resolve) => resolve({ scenes: [] }));
  await vi.waitFor(() =>
    expect(frame.send).toHaveBeenCalledWith('scenes.result', {
      requestId: 'busy-7',
      ok: true,
      kind: 'list',
      scenes: [],
    }),
  );
  api.mockResolvedValueOnce({ scenes: [] });
  listeners.get('scenes.request')!({ requestId: 'recovered', kind: 'list' } as never);
  await vi.waitFor(() =>
    expect(frame.send).toHaveBeenCalledWith('scenes.result', {
      requestId: 'recovered',
      ok: true,
      kind: 'list',
      scenes: [],
    }),
  );
  controller.dispose();
});

it.each([
  { refreshSceneGrant: false, expected: ['snapshot', 'snapshot', 'snapshot'] },
  { refreshSceneGrant: true, expected: ['snapshot', 'from-list', 'from-read'] },
])('handles scene response grants with renewal set to $refreshSceneGrant', async ({ refreshSceneGrant, expected }) => {
  vi.useFakeTimers();
  const listeners = new Map<string, (payload: never) => void>();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    sceneGrant: 'snapshot',
    ...(refreshSceneGrant ? { refreshSceneGrant } : {}),
    create: () => ({
      bridge: { dropped: 0 },
      on: (type: string, callback: (payload: never) => void) => {
        listeners.set(type, callback);
        return () => listeners.delete(type);
      },
      setMode: vi.fn(),
      setSettings: vi.fn(),
      send: vi.fn(),
      dispose: vi.fn(),
    }),
  });
  const ref = { scene: 'room', rev: 3, hash };
  api
    .mockResolvedValueOnce({ scenes: [ref], grant: 'from-list' })
    .mockResolvedValueOnce({ head: { rev: 3, doc: {} }, grant: 'from-read' })
    .mockResolvedValueOnce({ scenes: [] });
  const request = listeners.get('scenes.request')!;
  request({ requestId: 'one', kind: 'list' } as never);
  await vi.advanceTimersByTimeAsync(0);
  request({ requestId: 'two', kind: 'read', ref } as never);
  await vi.advanceTimersByTimeAsync(0);
  request({ requestId: 'three', kind: 'list' } as never);
  await vi.advanceTimersByTimeAsync(0);
  expect(api.mock.calls.map(([, init]) => init.headers?.['x-ogm-scene-grant'])).toEqual(expected);
  controller.dispose();
});

it('renews an idle scene grant in place and stops refreshing when the frame closes', async () => {
  vi.useFakeTimers();
  const listeners = new Map<string, (payload: never) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  api.mockImplementation(async (path: string) =>
    path.includes('scene-access') ? { grant: 'renewed' } : { scenes: [] },
  );
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
    draftGrant: 'owner-grant',
    refreshSceneGrant: true,
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(api).toHaveBeenCalledWith('/games/game/scene-access?build=build', expect.anything());
  listeners.get('scenes.request')!({ requestId: 'later', kind: 'list' } as never);
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenCalledWith(
    '/games/game/scenes?build=build',
    expect.objectContaining({
      headers: { 'x-ogm-scene-grant': 'renewed' },
    }),
  );
  controller.dispose();
  const count = api.mock.calls.length;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(api).toHaveBeenCalledTimes(count);
});

it.each([
  { code: 'ready-timeout', message: 'game did not become ready in time', fatal: true },
  { code: 'boot_failed', message: 'game rejected its mount', fatal: false },
])('aborts scene requests and stops renewing access after $code', async ({ code, message, fatal }) => {
  vi.useFakeTimers();
  let frameOptions!: GameFrameOptions;
  const listeners = new Map<string, (payload: never) => void>();
  const send = vi.fn();
  const signals: AbortSignal[] = [];
  api.mockImplementation(
    (_path: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) => {
        signals.push(signal);
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  );
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    refreshSceneGrant: true,
    create: (options) => {
      frameOptions = options;
      return {
        bridge: { dropped: 0 },
        on: vi.fn((type: string, callback: (payload: never) => void) => {
          listeners.set(type, callback);
          return () => listeners.delete(type);
        }),
        setMode: vi.fn(),
        setSettings: vi.fn(),
        send,
        dispose: vi.fn(),
      };
    },
  });
  await vi.advanceTimersByTimeAsync(30_000);
  listeners.get('scenes.request')!({ requestId: 'active', kind: 'list' } as never);
  expect(signals).toHaveLength(2);
  const failure = { code, message };
  frameOptions.onError?.(failure);
  if (fatal) frameOptions.onFatal?.(failure);
  expect(controller.state()).toMatchObject({ bridgeState: 'error', errorCode: failure.code });
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(api).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalledWith('scenes.result', expect.anything());
  controller.dispose();
});

it('waits for the host rate window before starting a scene request', async () => {
  vi.useFakeTimers();
  api.mockResolvedValue({ scenes: [] });
  const listeners = new Map<string, (payload: never) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
  });
  await vi.advanceTimersByTimeAsync(300);
  for (let index = 0; index < 12; index++) {
    listeners.get('scenes.request')!({ requestId: `scene-${index}`, kind: 'list' } as never);
    await vi.advanceTimersByTimeAsync(0);
  }
  await vi.advanceTimersByTimeAsync(701);
  listeners.get('scenes.request')!({ requestId: 'delayed', kind: 'list' } as never);
  expect(api).toHaveBeenCalledTimes(12);
  expect(frame.send).not.toHaveBeenCalledWith('scenes.result', { requestId: 'delayed', ok: false });
  await vi.advanceTimersByTimeAsync(300);
  expect(api).toHaveBeenCalledTimes(13);
  expect(frame.send).toHaveBeenCalledWith('scenes.result', {
    requestId: 'delayed',
    ok: true,
    kind: 'list',
    scenes: [],
  });
  controller.dispose();
});

it('aborts stalled scene requests and starts a waiting request', async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  api.mockImplementation((_path: string, init: { signal: AbortSignal }) => {
    signals.push(init.signal);
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  const listeners = new Map<string, (payload: never) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
  });
  for (let index = 0; index < 5; index++) {
    listeners.get('scenes.request')!({ requestId: `slow-${index}`, kind: 'list' } as never);
  }
  expect(api).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(signals.slice(0, 4).every((signal) => signal.aborted)).toBe(true);
  expect(api).toHaveBeenCalledTimes(5);
  controller.dispose();
  expect(signals[4]?.aborted).toBe(true);
});

it('forwards the same saved editor revision to the running game', async () => {
  const doc: SceneDoc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'room',
    packAdapter: 'models-3d',
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: { wall: { asset: 't3:game/wall', layer: 'objects', pose: { x: 1, y: 2 } } },
    hd2d: {},
  };
  api.mockImplementation(async (path: string) => {
    if (path.endsWith('/revisions')) return { rev: 3, doc, saved: true };
    if (path.endsWith(`/scenes/room?build=build&rev=3&hash=${hash}`)) return { head: { rev: 3, doc } };
    throw new Error('unavailable');
  });
  const saved = await saveEditorScene('game', 'room', { baseRev: 2, doc });
  const listeners = new Map<string, (payload: never) => void>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      listeners.set(type, callback);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 0, doc: {} as DesignDoc },
    create: () => frame,
  });
  listeners.get('scenes.request')!({
    requestId: 'read',
    kind: 'read',
    ref: { scene: 'room', rev: saved.rev, hash },
  } as never);
  await vi.waitFor(() =>
    expect(frame.send).toHaveBeenCalledWith('scenes.result', {
      requestId: 'read',
      ok: true,
      kind: 'read',
      head: { rev: saved.rev, doc: saved.doc },
    }),
  );
  controller.dispose();
});
