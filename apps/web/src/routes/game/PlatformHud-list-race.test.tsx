import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameFrameController } from '../../features/editor/frame';
import { PlatformHud, type PlatformSaveApi } from './PlatformHud';

afterEach(cleanup);

it('ignores an old initial slot list after a newer save refresh', async () => {
  let emit!: (save: { saveSchemaVersion: number; data: unknown }) => void;
  let finishInitial!: (result: { available: true; value: { slots: never[] } }) => void;
  const frame = {
    onSaveWrite: vi.fn((callback) => {
      emit = callback;
      return vi.fn();
    }),
    onEvent: vi.fn(() => vi.fn()),
    onSaveLoadError: vi.fn(() => vi.fn()),
    setSettings: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  } as unknown as GameFrameController;
  const list = vi
    .fn()
    .mockImplementationOnce(() => new Promise((resolve) => (finishInitial = resolve)))
    .mockResolvedValue({ available: true, value: { slots: [{ slotId: 'auto', headRevision: 2, status: 'ok' }] } });
  const write = vi.fn().mockResolvedValue(undefined);
  const saveContext = { branch: 'main', buildId: 'build' };
  render(
    <PlatformHud
      build="draft"
      frame={frame}
      gameId="game"
      paused={false}
      saveContext={saveContext}
      saves
      onResume={vi.fn()}
      saveApi={{ localFirst: true, list, read: vi.fn(), write }}
    />,
  );
  await waitFor(() => expect(frame.onSaveWrite).toHaveBeenCalled());
  act(() => emit({ saveSchemaVersion: 1, data: { n: 1 } }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  await act(async () => finishInitial({ available: true, value: { slots: [] } }));
  act(() => emit({ saveSchemaVersion: 1, data: { n: 2 } }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1]?.[3]).toBe(2);
});

it('keeps the active slot list when a previous save scope finishes writing', async () => {
  let emit!: (save: { saveSchemaVersion: number; data: unknown }) => void;
  let finishOldWrite!: () => void;
  let finishCurrentList!: (result: Awaited<ReturnType<PlatformSaveApi['list']>>) => void;
  const frame = {
    onSaveWrite: vi.fn((callback) => {
      emit = callback;
      return vi.fn();
    }),
    onEvent: vi.fn(() => vi.fn()),
    onSaveLoadError: vi.fn(() => vi.fn()),
    setSettings: vi.fn(),
  } as unknown as GameFrameController;
  const emptySlots = { available: true as const, value: { slots: [] } };
  const previous = {
    localFirst: true,
    list: vi.fn().mockResolvedValue(emptySlots),
    read: vi.fn(),
    write: vi.fn(() => new Promise<void>((resolve) => (finishOldWrite = resolve))),
  };
  const current = {
    localFirst: true,
    list: vi.fn<PlatformSaveApi['list']>(() => new Promise((resolve) => (finishCurrentList = resolve))),
    read: vi.fn(),
    write: vi.fn().mockResolvedValue(undefined),
  };
  const props = {
    build: 'draft' as const,
    frame,
    gameId: 'game',
    paused: false,
    saveContext: { branch: 'main', buildId: 'build' },
    saves: true,
    onResume: vi.fn(),
  };
  const view = render(<PlatformHud {...props} saveApi={previous} />);
  await waitFor(() => expect(previous.list).toHaveBeenCalled());
  act(() => emit({ saveSchemaVersion: 1, data: { n: 1 } }));
  await waitFor(() => expect(previous.write).toHaveBeenCalled());
  view.rerender(<PlatformHud {...props} saveApi={current} />);
  await waitFor(() => expect(current.list).toHaveBeenCalled());
  await act(async () => finishOldWrite());
  await act(async () =>
    finishCurrentList({
      available: true,
      value: {
        slots: [{ slotId: 'auto', headRevision: 7, status: 'ok', kind: 'auto', userId: 'user', gameId: 'game' }],
      },
    }),
  );
  act(() => emit({ saveSchemaVersion: 1, data: { n: 2 } }));
  await waitFor(() =>
    expect(current.write).toHaveBeenCalledWith('game', 'auto', expect.anything(), 7, props.saveContext),
  );
});
