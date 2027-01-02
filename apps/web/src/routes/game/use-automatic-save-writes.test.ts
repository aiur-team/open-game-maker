import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useAutomaticSaveWrites } from './use-automatic-save-writes';

it('drops an older automatic save still queued when an explicit checkpoint starts', async () => {
  let release!: () => void;
  let receive!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const queue = {
    current: new Promise<void>((resolve) => {
      release = resolve;
    }) as Promise<unknown>,
  };
  let generation = 0;
  const write = vi.fn();
  const options = {
    frame: {
      onSaveWrite: (callback: typeof receive) => {
        receive = callback;
        return () => {};
      },
    },
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    saveApi: { localFirst: true, writeGeneration: () => generation, write },
    saveQueueRef: queue,
    saveContextRef: { current: {} },
    saveAction: { current: undefined },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast: vi.fn(),
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  receive({ saveSchemaVersion: 1, data: 'old' });
  generation += 1;
  release();
  await queue.current;
  expect(write).not.toHaveBeenCalled();
  view.unmount();
});

it('waits for a failed checkpoint and then persists the still-valid automatic save', async () => {
  let release!: () => void;
  let receive!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const write = vi.fn().mockResolvedValue(undefined);
  const options = {
    frame: {
      onSaveWrite: (callback: typeof receive) => {
        receive = callback;
        return () => {};
      },
    },
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    saveApi: {
      localFirst: true,
      writeGeneration: () => 0,
      waitForCheckpoint: () => barrier,
      write,
      list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
    },
    saveQueueRef: queue,
    saveContextRef: { current: {} },
    saveAction: { current: undefined },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast: vi.fn(),
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  receive({ saveSchemaVersion: 1, data: 'old' });
  await Promise.resolve();
  expect(write).not.toHaveBeenCalled();
  release();
  await queue.current;
  expect(write).toHaveBeenCalledOnce();
  view.unmount();
});

it('ignores a late callback from a retired frame', async () => {
  let receive!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const write = vi.fn();
  const options = {
    frame: {
      onSaveWrite: (callback: typeof receive) => {
        receive = callback;
        return () => {};
      },
    },
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    saveApi: { localFirst: true, write },
    saveQueueRef: queue,
    saveContextRef: { current: {} },
    saveAction: { current: undefined },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast: vi.fn(),
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  view.unmount();
  receive({ saveSchemaVersion: 1, data: 'old' });
  await queue.current;
  expect(write).not.toHaveBeenCalled();
});

it.each([
  ['an autosave waiting for the player to choose a save', 'save conflict', undefined, []],
  ['any other failed autosave', 'save invalid', undefined, [['Save failed']]],
  [
    'a save the player asked for while two saves wait',
    'save conflict',
    { kind: 'write', slotId: 'auto', phase: 'capturing' },
    [['Save failed']],
  ],
])('says what it should for %s', async (_case, message, action, said) => {
  let receive!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const toast = vi.fn();
  const options = {
    frame: {
      onSaveWrite: (callback: typeof receive) => {
        receive = callback;
        return () => {};
      },
    },
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    saveApi: {
      localFirst: true,
      write: vi.fn().mockRejectedValue(new Error(message)),
      list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
    },
    saveQueueRef: queue,
    saveContextRef: { current: {} },
    saveAction: { current: action },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast,
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  for (const data of ['first', 'second']) receive({ saveSchemaVersion: 1, data });
  await queue.current;
  expect(toast.mock.calls).toEqual([...said, ...said]);
  view.unmount();
});

it.each([
  ['save quota', 1],
  ['save invalid', 1],
  ['save conflict', 0],
  ['save client closed', 0],
])('after "%s" it says %i times that the save is on this device', async (message, times) => {
  let receive!: (value: { saveSchemaVersion: number; data: unknown }) => void;
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const onSavePersisted = vi.fn();
  const options = {
    frame: {
      onSaveWrite: (callback: typeof receive) => {
        receive = callback;
        return () => {};
      },
    },
    gameId: 'game',
    saves: true,
    savesAvailable: true,
    saveWritesDisabled: false,
    onSavePersisted,
    saveApi: {
      localFirst: true,
      write: vi.fn().mockRejectedValue(new Error(message)),
      list: vi.fn().mockResolvedValue({ available: true, value: { slots: [] } }),
    },
    saveQueueRef: queue,
    saveContextRef: { current: {} },
    saveAction: { current: undefined },
    manualRestoreFrame: { current: undefined },
    slotsRef: { current: undefined },
    listGeneration: { current: 0 },
    setSlots: vi.fn(),
    toast: vi.fn(),
  } as unknown as Parameters<typeof useAutomaticSaveWrites>[0];
  const view = renderHook(() => useAutomaticSaveWrites(options));
  receive({ saveSchemaVersion: 1, data: 'run' });
  await queue.current;
  expect(onSavePersisted).toHaveBeenCalledTimes(times);
  view.unmount();
});
