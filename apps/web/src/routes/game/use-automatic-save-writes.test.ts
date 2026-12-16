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
