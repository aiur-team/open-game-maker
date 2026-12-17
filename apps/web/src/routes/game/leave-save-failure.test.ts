import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { GameFrameController } from '../../features/editor/frame';
import type { PlayerSaves } from './player-saves';
import { pushToast } from '../../lib/notify/slice';
import { tryPersistBeforeLeave, useFinalNativeCheckpoint } from './leave-save';

vi.mock('../../lib/notify/slice', () => ({ pushToast: vi.fn() }));

it('runs quit only after a durable checkpoint, and reports a later quit-save failure', async () => {
  const save = { saveSchemaVersion: 1, data: { level: 4 } };
  const captureSave = vi.fn().mockResolvedValue(save);
  const checkpoint = vi
    .fn()
    .mockRejectedValueOnce(new Error('quota'))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('final quota'));
  const frame = { pause: vi.fn(), captureSave } as unknown as GameFrameController;
  const view = renderHook(() =>
    useFinalNativeCheckpoint({
      routeKey: 'current',
      frame: { current: frame },
      frameState: { bridgeState: 'ready', dropped: 0, manifest: { saves: true, asyncSaves: true } as never },
      saves: { checkpoint } as unknown as PlayerSaves,
      mode: 'play',
      isSlice: false,
      scenario: null,
      freshStart: false,
      openMenu: vi.fn(),
      lockMenu: vi.fn(),
    }),
  );
  expect(await view.result.current.checkpoint()).toBe(false);
  await view.result.current.finishClose();
  expect(captureSave).not.toHaveBeenCalledWith({ closing: true });
  expect(await view.result.current.checkpoint()).toBe(true);
  expect(captureSave).not.toHaveBeenCalledWith({ closing: true });
  await view.result.current.finishClose();
  expect(captureSave).toHaveBeenLastCalledWith({ closing: true });
  expect(pushToast).toHaveBeenCalledWith(
    'Your last checkpoint was saved, but changes made while closing could not be saved',
  );
  view.unmount();
});

it('holds the close lock during the final save and stops navigation if the route changes', async () => {
  let finishFinal!: () => void;
  const save = { saveSchemaVersion: 1, data: { level: 5 } };
  const checkpoint = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFinal = resolve;
        }),
    );
  const lockMenu = vi.fn();
  const frame = { pause: vi.fn(), captureSave: vi.fn().mockResolvedValue(save) } as unknown as GameFrameController;
  const options = {
    frame: { current: frame },
    frameState: { bridgeState: 'ready' as const, dropped: 0, manifest: { saves: true, asyncSaves: true } as never },
    saves: { checkpoint } as unknown as PlayerSaves,
    mode: 'play' as const,
    isSlice: false,
    scenario: null,
    freshStart: false,
    openMenu: vi.fn(),
    lockMenu,
  };
  const view = renderHook((routeKey: string) => useFinalNativeCheckpoint({ ...options, routeKey }), {
    initialProps: 'first',
  });
  expect(await view.result.current.checkpoint()).toBe(true);
  const closing = view.result.current.finishClose();
  await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledTimes(2));
  expect(view.result.current.inProgress.current).toBe(true);
  expect(lockMenu).toHaveBeenLastCalledWith(true);
  expect(await view.result.current.checkpoint()).toBe(false);
  view.rerender('second');
  finishFinal();
  expect(await closing).toBe(false);
  expect(lockMenu).toHaveBeenLastCalledWith(false);
  view.unmount();
});

it.each(['capture', 'storage'] as const)('keeps the game open when %s fails', async (failure) => {
  const save = { saveSchemaVersion: 1, data: { level: 3 } };
  const captureSave =
    failure === 'capture' ? vi.fn().mockRejectedValue(new Error('capture')) : vi.fn().mockResolvedValue(save);
  const checkpoint =
    failure === 'storage' ? vi.fn().mockRejectedValue(new Error('quota')) : vi.fn().mockResolvedValue(undefined);
  const onFailure = vi.fn();
  const proceed = await tryPersistBeforeLeave(
    { pause: vi.fn(), captureSave } as unknown as GameFrameController,
    { checkpoint } as unknown as PlayerSaves,
    onFailure,
  );
  expect(proceed).toBe(false);
  expect(onFailure).toHaveBeenCalledOnce();
});

it('keeps a transition pending until the final snapshot is durable', async () => {
  let finish!: () => void;
  const save = { saveSchemaVersion: 1, data: { level: 4 } };
  const checkpoint = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const lockMenu = vi.fn();
  const openMenu = vi.fn();
  const frame = { pause: vi.fn(), captureSave: vi.fn().mockResolvedValue(save) } as unknown as GameFrameController;
  const view = renderHook(() =>
    useFinalNativeCheckpoint({
      routeKey: 'current',
      frame: { current: frame },
      frameState: { bridgeState: 'ready', dropped: 0, manifest: { saves: true, asyncSaves: true } as never },
      saves: { checkpoint } as unknown as PlayerSaves,
      mode: 'play',
      isSlice: false,
      scenario: null,
      freshStart: false,
      openMenu,
      lockMenu,
    }),
  );
  let advanced = false;
  const pending = view.result.current.checkpoint().then((saved) => (advanced = saved));
  await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  expect(advanced).toBe(false);
  expect(openMenu).toHaveBeenCalledWith(true);
  expect(lockMenu).toHaveBeenCalledWith(true);
  expect(view.result.current.inProgress.current).toBe(true);
  expect(await view.result.current.checkpoint()).toBe(false);
  finish();
  await pending;
  expect(advanced).toBe(true);
  expect(lockMenu).toHaveBeenLastCalledWith(false);
  view.unmount();
});

it('allows leaving a storage-backed import while its first frame is still loading', async () => {
  const captureSave = vi.fn().mockRejectedValue(new Error('engine still loading'));
  const checkpoint = vi.fn();
  const lockMenu = vi.fn();
  const view = renderHook(() =>
    useFinalNativeCheckpoint({
      routeKey: 'current',
      frame: { current: { pause: vi.fn(), captureSave } as unknown as GameFrameController },
      frameState: {
        bridgeState: 'ready',
        dropped: 0,
        manifest: {
          saves: true,
          asyncSaves: true,
          capabilities: ['external-game'],
          importedSave: { format: 'scoped-storage-v1' },
        } as never,
      },
      saves: { checkpoint } as unknown as PlayerSaves,
      mode: 'play',
      isSlice: false,
      scenario: null,
      freshStart: false,
      openMenu: vi.fn(),
      lockMenu,
    }),
  );
  await expect(view.result.current.checkpoint()).resolves.toBe(true);
  expect(captureSave).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
  expect(lockMenu).not.toHaveBeenCalled();
});

it('finishes saving without resuming the old navigation after a route change', async () => {
  let finish!: () => void;
  const save = { saveSchemaVersion: 1, data: { level: 5 } };
  const checkpoint = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const frame = { pause: vi.fn(), captureSave: vi.fn().mockResolvedValue(save) } as unknown as GameFrameController;
  const options = {
    frame: { current: frame },
    frameState: { bridgeState: 'ready' as const, dropped: 0, manifest: { saves: true, asyncSaves: true } as never },
    saves: { checkpoint } as unknown as PlayerSaves,
    mode: 'play' as const,
    isSlice: false,
    scenario: null,
    freshStart: false,
    openMenu: vi.fn(),
    lockMenu: vi.fn(),
  };
  const view = renderHook((routeKey: string) => useFinalNativeCheckpoint({ ...options, routeKey }), {
    initialProps: 'original',
  });
  const pending = view.result.current.checkpoint();
  await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledWith(save, { frame }));
  view.rerender('replaced');
  finish();
  await expect(pending).resolves.toBe(false);
  expect(options.lockMenu).toHaveBeenLastCalledWith(false);
});
