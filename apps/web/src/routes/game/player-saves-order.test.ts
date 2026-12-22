import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  options: undefined as
    | undefined
    | { userId: string; gameId: string; fetch: typeof globalThis.fetch; onState(slot: string, state: string): void },
  put: vi.fn(),
  loadLocal: vi.fn(),
  confirmLocal: vi.fn(),
  protectUnversioned: vi.fn(),
  loadLocalSlots: vi.fn(),
  cacheCloud: vi.fn(),
  start: vi.fn(),
  lease: vi.fn().mockResolvedValue({ expiresAt: 'later' }),
  suspend: vi.fn(),
  resume: vi.fn(),
  dispose: vi.fn(),
  close: vi.fn(),
  getOptionalSaves: vi.fn(),
  getSave: vi.fn(),
  pushToast: vi.fn(),
  reason: vi.fn(() => 'checkpoint'),
}));
vi.mock('@gm/sdk/saves', () => ({
  Outbox: { open: vi.fn(async () => ({ close: mocks.close })) },
  SaveClient: class {
    constructor(options: typeof mocks.options) {
      mocks.options = options;
    }
    put = mocks.put;
    loadLocal = mocks.loadLocal;
    confirmLocal = mocks.confirmLocal;
    protectUnversioned = mocks.protectUnversioned;
    loadLocalSlots = mocks.loadLocalSlots;
    recoveryCopies = async () => [];
    cacheCloud = mocks.cacheCloud;
    start = mocks.start;
    lease = mocks.lease;
    suspend = mocks.suspend;
    resume = mocks.resume;
    dispose = mocks.dispose;
  },
}));
vi.mock('../../features/editor/api', () => ({
  getOptionalSaves: mocks.getOptionalSaves,
  getSaveWithRevision: mocks.getSave,
  saveDeviceId: () => 'device_one',
  tabId: 'tab_one',
  saveReason: mocks.reason,
}));
vi.mock('../../lib/notify/slice', () => ({ pushToast: mocks.pushToast }));

import { PlayerSaves } from './player-saves';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.options = undefined;
  mocks.reason.mockReturnValue('checkpoint');
  mocks.loadLocalSlots.mockResolvedValue([]);
});

it('waits for an older write before persisting the final checkpoint', async () => {
  let finish!: () => void;
  mocks.put
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ state: 'queued' });
        }),
    )
    .mockResolvedValueOnce({ state: 'queued' });
  mocks.loadLocal.mockResolvedValue(undefined);
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const older = saves.write('game_one', 'auto', { saveSchemaVersion: 1, data: 'old' }, undefined, {
    branch: 'main',
    buildId: 'build_one',
  });
  await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
  const closing = saves.checkpoint({ saveSchemaVersion: 1, data: 'quit' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.put).toHaveBeenCalledOnce();
  finish();
  await Promise.all([older, closing]);
  expect(mocks.put.mock.calls.map((call) => call[1].data)).toEqual(['old', 'quit']);
  saves.dispose();
});

it('keeps queued automatic saves eligible if a checkpoint fails', async () => {
  let fail!: (error: Error) => void;
  mocks.loadLocal.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const generation = saves.writeGeneration();
  const checkpoint = saves.checkpoint({ saveSchemaVersion: 1, data: 'closing' });
  await vi.waitFor(() => expect(mocks.loadLocal).toHaveBeenCalledOnce());
  let settled = false;
  const waiting = saves.waitForCheckpoint().then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  fail(new Error('quota'));
  await expect(checkpoint).rejects.toThrow('quota');
  await waiting;
  expect(saves.writeGeneration()).toBe(generation);
  saves.dispose();
});

it('supersedes delayed saves from old captures and seals the stream only after a durable close', async () => {
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.put.mockResolvedValue({ state: 'queued' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  saves.forManifest({
    importedSave: {
      upstream: 'v1',
      engine: 'love-11.5',
      game: 'game',
      mods: [],
      shim: 'emscripten-v1',
      format: 'love-files-v1',
      namespace: 'game',
    },
  });
  const ordered = (stream: string, sequence: number, reason = 'checkpoint') => ({
    saveSchemaVersion: 1,
    data: 'save',
    reason,
    _ogmOrder: { stream, sequence },
  });
  const old = ordered('frame-a', 1);
  await saves.checkpoint(ordered('frame-a', 2));
  expect(saves.isSuperseded(old)).toBe(true);
  expect(saves.isSuperseded(ordered('frame-a', 3, 'migration'))).toBe(true);
  expect(saves.isSuperseded(ordered('frame-a', 3))).toBe(false);
  expect(mocks.put.mock.calls.at(-1)?.[1]).not.toHaveProperty('_ogmOrder');
  mocks.put.mockRejectedValueOnce(new Error('quota'));
  await expect(saves.checkpoint(ordered('frame-a', 4), { closing: true })).rejects.toThrow('quota');
  expect(saves.isSuperseded(ordered('frame-a', 3))).toBe(false);
  await saves.checkpoint(ordered('frame-a', 4), { closing: true });
  expect(saves.isSuperseded(ordered('frame-a', 5))).toBe(true);
  expect(saves.isSuperseded(ordered('frame-b', 1))).toBe(false);
  await saves.checkpoint(ordered('frame-b', 2));
  expect(saves.isSuperseded(ordered('frame-a', 9))).toBe(true);
  saves.dispose();
});

it('does not retire a replacement frame first seen while an older checkpoint is pending', async () => {
  let finish!: () => void;
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.put.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ state: 'queued' });
      }),
  );
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const ordered = (stream: string) => ({ saveSchemaVersion: 1, data: 'save', _ogmOrder: { stream, sequence: 1 } });
  const frameA = {};
  const frameB = {};
  saves.registerFrame(frameA);
  const old = saves.checkpoint(ordered('frame-a'), { closing: true, frame: frameA });
  await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
  saves.registerFrame(frameB);
  finish();
  await old;
  expect(saves.isSuperseded(ordered('frame-b'), frameB)).toBe(false);
  mocks.put.mockResolvedValueOnce({ state: 'queued' });
  await saves.checkpoint(ordered('frame-b'), { frame: frameB });
  expect(saves.isSuperseded(ordered('frame-a'), frameA)).toBe(true);
  await expect(saves.checkpoint(ordered('frame-a'), { frame: frameA })).rejects.toThrow('save frame retired');
  saves.dispose();
});

it('does not let an old checkpoint overwrite a newer frame automatic save in flight', async () => {
  let finish!: () => void;
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.put.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ state: 'queued' });
      }),
  );
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const frameA = {};
  const frameB = {};
  saves.registerFrame(frameA);
  saves.registerFrame(frameB);
  const newer = saves.writeForFrame(
    frameB,
    undefined,
    'game_one',
    'auto',
    { saveSchemaVersion: 1, data: 'new' },
    undefined,
    {
      branch: 'main',
      buildId: 'build_one',
    },
  );
  await vi.waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
  const old = saves.checkpoint({ saveSchemaVersion: 1, data: 'old' }, { frame: frameA });
  finish();
  await newer;
  await expect(old).rejects.toThrow('save frame retired');
  expect(mocks.put).toHaveBeenCalledOnce();
  saves.dispose();
});

it('serializes a newer frame manual save behind an older checkpoint', async () => {
  let finishRead!: () => void;
  mocks.loadLocal.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = () => resolve(undefined);
      }),
  );
  mocks.put.mockResolvedValue({ state: 'queued' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const frameA = {};
  const frameB = {};
  saves.registerFrame(frameA);
  saves.registerFrame(frameB);
  const old = saves.checkpoint({ saveSchemaVersion: 1, data: 'old' }, { frame: frameA });
  await vi.waitFor(() => expect(mocks.loadLocal).toHaveBeenCalledOnce());
  const newer = saves.writeForFrame(
    frameB,
    undefined,
    'game_one',
    'auto',
    { saveSchemaVersion: 1, data: 'new' },
    undefined,
    {
      branch: 'main',
      buildId: 'build_one',
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.put).not.toHaveBeenCalled();
  finishRead();
  await Promise.all([old, newer]);
  expect(mocks.put.mock.calls.map((call) => call[1].data)).toEqual(['old', 'new']);
  saves.dispose();
});

it.each([true, false])('rechecks a queued automatic save after a checkpoint (ordered: %s)', async (ordered) => {
  mocks.loadLocal.mockResolvedValue(undefined);
  mocks.put.mockResolvedValue({ state: 'queued' });
  const saves = new PlayerSaves({ userId: 'user_one', gameId: 'game_one', branch: 'main', buildId: 'build_one' });
  const frame = {};
  saves.registerFrame(frame);
  const generation = saves.writeGeneration();
  const marker = (sequence: number) => (ordered ? { _ogmOrder: { stream: 'frame', sequence } } : {});
  const checkpoint = saves.checkpoint({ saveSchemaVersion: 1, data: 'new', ...marker(2) }, { frame });
  const stale = saves.writeForFrame(
    frame,
    generation,
    'game_one',
    'auto',
    { saveSchemaVersion: 1, data: 'old', ...marker(1) },
    undefined,
    { branch: 'main', buildId: 'build_one' },
  );
  await checkpoint;
  await expect(stale).rejects.toThrow('save superseded');
  expect(mocks.put).toHaveBeenCalledOnce();
  saves.dispose();
});
