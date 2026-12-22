import { afterEach, expect, it, vi } from 'vitest';

import type { GameFrameOptions } from '@gm/host';
import type { DesignDoc, GameManifest, SaveData } from '@ogm/contracts/browser';

import { mountGameFrame } from './frame';

const manifest = {
  id: 'cellar',
  title: 'Goblin Cellar',
  inputs: { actions: {} },
} as GameManifest;

afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem('ogm.hostAudio');
  vi.useRealTimers();
});

it('does not consume startup writes when an away observer subscribes first', () => {
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      const callbacks = listeners.get(type) ?? new Set();
      callbacks.add(callback);
      listeners.set(type, callbacks);
      return () => callbacks.delete(callback);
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
    design: { rev: 1, doc: {} as DesignDoc },
    create: () => frame,
  });
  const observe = vi.fn();
  controller.observeSaveWrite!(observe);
  const migrated = { saveSchemaVersion: 1, data: { migrated: true } };
  for (const callback of listeners.get('save.write') ?? []) callback(migrated as never);
  const persist = vi.fn();
  controller.onSaveWrite(persist);
  expect(observe).toHaveBeenCalledWith(migrated);
  expect(persist).toHaveBeenCalledWith(migrated);
  controller.dispose();
});
it.each([false, true])('restores before resuming a startup hold, with an ongoing pause of %s', async (keepPaused) => {
  let options: GameFrameOptions | undefined;
  let resolveSave!: (save: { saveSchemaVersion: number; data: unknown }) => void;
  let restored!: () => void;
  let applied!: () => void;
  let startupWrite!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
  const confirmed = vi.fn().mockResolvedValue(undefined);
  const designConfirmed = vi.fn();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      if (type === 'design.applied') applied = () => callback({ rev: 1, result: 'live' } as never);
      if (type === 'save.write') startupWrite = (value) => callback(value as never);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    restoreSave: vi.fn(
      (value: SaveData<unknown>) =>
        new Promise<SaveData<unknown>>((resolve) => {
          restored = () => resolve(value);
        }),
    ),
    dispose: vi.fn(),
  };
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: () =>
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
    onStartupRestoreSuccess: confirmed,
    onStartupRestored: designConfirmed,
  });
  expect(options?.startupHold).toBe(true);
  controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  options?.onReady?.(manifest, [], true);
  applied();
  expect(controller.state().bridgeState).toBe('connecting');
  await vi.waitFor(() => expect(resolveSave).toBeTypeOf('function'));
  controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  resolveSave(save);
  await vi.waitFor(() => expect(frame.restoreSave).toHaveBeenCalledWith(save, { allowLegacyAck: true }));
  controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  expect(confirmed).not.toHaveBeenCalled();
  expect(controller.state().bridgeState).toBe('connecting');
  controller.pause();
  if (!keepPaused) controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  startupWrite(save);
  restored();
  await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
  expect(confirmed).toHaveBeenCalledOnce();
  expect(designConfirmed).toHaveBeenCalledOnce();
  if (keepPaused) {
    expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
    controller.resume();
  }
  expect(frame.send.mock.calls.map(([type]) => type)).toEqual(['design.apply', 'lifecycle.pause', 'lifecycle.resume']);
  const onSaveWrite = vi.fn();
  controller.onSaveWrite(onSaveWrite);
  expect(onSaveWrite).toHaveBeenCalledWith(save);
  controller.dispose();
});

it('restores a snapshot in edit mode and keeps it paused until the host can resume', async () => {
  let options: GameFrameOptions | undefined;
  let restored!: () => void;
  let applied!: () => void;
  let canResume = false;
  const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn((type: string, callback: (payload: never) => void) => {
      if (type === 'design.applied') applied = () => callback({ rev: 1, result: 'live' } as never);
      return vi.fn();
    }),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    restoreSave: vi.fn(
      (value: SaveData<unknown>) =>
        new Promise<SaveData<unknown>>((resolve) => {
          restored = () => resolve(value);
        }),
    ),
    dispose: vi.fn(),
  };
  const confirmed = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'edit',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: async () => save,
    onStartupRestored: confirmed,
    canResume: () => canResume,
  });
  options?.onReady?.(manifest, [], true);
  applied();
  await vi.waitFor(() => expect(frame.restoreSave).toHaveBeenCalledWith(save, { allowLegacyAck: true }));
  restored();
  await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
  expect(confirmed).toHaveBeenCalledOnce();
  controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  canResume = true;
  controller.resume();
  expect(frame.send).toHaveBeenCalledWith('lifecycle.resume', {});
  controller.dispose();
});

it.each([false, true])('preserves a terminal runtime failure during startup restore (sent: %s)', async (sent) => {
  vi.useFakeTimers();
  let options: GameFrameOptions | undefined;
  const save = { saveSchemaVersion: 1, data: { room: 'crypt' } };
  let resolveSave!: (value: typeof save) => void;
  const restore = new Promise<typeof save>((resolve) => {
    resolveSave = resolve;
  });
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    restoreSave: vi.fn(() => new Promise<SaveData<unknown>>(() => {})),
    dispose: vi.fn(),
  };
  const onStartupRestored = vi.fn();
  const onStartupRestoreError = vi.fn();
  const onRoomMessage = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: () => restore,
    failStartupOnRestoreError: true,
    onStartupRestored,
    onStartupRestoreError,
    onRoomMessage,
  });
  options?.onReady?.(manifest, [], true);
  if (sent) resolveSave(save);
  await vi.advanceTimersByTimeAsync(0);

  options?.onError?.({ code: 'runtime-out-of-memory', message: 'Could not allocate memory' });
  if (!sent) resolveSave(save);
  await vi.advanceTimersByTimeAsync(35_000);

  expect(controller.state()).toMatchObject({
    bridgeState: 'error',
    errorCode: 'runtime-out-of-memory',
    error: 'Could not allocate memory',
  });
  expect(frame.send.mock.calls.map(([type]) => type)).toEqual(['design.apply']);
  expect(frame.restoreSave).toHaveBeenCalledTimes(sent ? 1 : 0);
  expect(onStartupRestored).not.toHaveBeenCalled();
  expect(onStartupRestoreError).not.toHaveBeenCalled();
  expect(onRoomMessage).not.toHaveBeenCalled();
  controller.dispose();
});

it('protects an existing save when a legacy game cannot hold startup', async () => {
  let options: GameFrameOptions | undefined;
  const restore = vi.fn().mockResolvedValue({ saveSchemaVersion: 1, data: {} });
  const error = vi.fn();
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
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
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: restore,
    onStartupRestoreError: error,
  });
  options?.onReady?.({ ...manifest, saves: true }, []);
  await vi.waitFor(() =>
    expect(controller.state()).toMatchObject({
      bridgeState: 'ready',
      startupSaveError: true,
      startupRecoveryUnavailable: true,
    }),
  );
  expect(restore).toHaveBeenCalledOnce();
  expect(frame.send).not.toHaveBeenCalledWith('save.restore', expect.anything());
  expect(error).toHaveBeenCalledOnce();
  controller.dispose();
});
it('keeps saving available for a legacy game with no existing save', async () => {
  let options: GameFrameOptions | undefined;
  const restore = vi.fn().mockResolvedValue(undefined);
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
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
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: restore,
  });
  controller.resume();
  expect(frame.send).not.toHaveBeenCalledWith('lifecycle.resume', {});
  options?.onReady?.({ ...manifest, saves: true }, []);
  await vi.waitFor(() => expect(controller.state().bridgeState).toBe('ready'));
  expect(restore).toHaveBeenCalledOnce();
  expect(controller.state().startupSaveError).toBeUndefined();
  expect(frame.send).toHaveBeenCalledWith('lifecycle.resume', {});
  controller.dispose();
});
it('disables legacy manual recovery when the startup lookup fails', async () => {
  let options: GameFrameOptions | undefined;
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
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
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: async () => {
      throw new Error('lookup failed');
    },
  });
  options?.onReady?.({ ...manifest, saves: true }, []);
  await vi.waitFor(() =>
    expect(controller.state()).toMatchObject({
      bridgeState: 'ready',
      startupSaveError: true,
      startupRecoveryUnavailable: true,
    }),
  );
  controller.dispose();
});
it('disables saving for the session when the startup load fails', async () => {
  let options: GameFrameOptions | undefined;
  const frame = {
    bridge: { dropped: 0 },
    on: vi.fn(() => vi.fn()),
    setMode: vi.fn(),
    setSettings: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn(),
  };
  const error = vi.fn();
  const controller = mountGameFrame({
    container: document.createElement('div'),
    gamesOrigin: 'http://127.0.0.1:10001',
    gameId: 'game',
    buildId: 'build',
    mode: 'play',
    design: { rev: 1, doc: {} as DesignDoc },
    create: (value) => {
      options = value;
      return frame;
    },
    startupRestore: async () => {
      throw new Error('offline');
    },
    onStartupRestoreError: error,
  });
  options?.onReady?.(manifest, [], true);
  await vi.waitFor(() => expect(controller.state()).toMatchObject({ bridgeState: 'ready', startupSaveError: true }));
  expect(error).toHaveBeenCalledOnce();
  expect(frame.send).toHaveBeenCalledWith('lifecycle.resume', {});
  controller.dispose();
});
