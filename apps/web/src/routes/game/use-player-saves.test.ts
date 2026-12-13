import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, StrictMode, type PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';

const lifecycle = vi.hoisted(() => ({ start: vi.fn(async () => undefined), suspend: vi.fn(), dispose: vi.fn() }));
vi.mock('./player-saves', () => ({
  PlayerSaves: class {
    start = lifecycle.start;
    suspend = lifecycle.suspend;
    dispose = lifecycle.dispose;
  },
}));
vi.mock('../../lib/notify/slice', () => ({ pushToast: vi.fn() }));

import { usePlayerSaves } from './use-player-saves';

it('keeps the save client stable across play and edit while stopping its lease', () => {
  const base: Parameters<typeof usePlayerSaves>[0] = {
    userId: 'user',
    gameId: 'game',
    branch: 'main',
    buildId: 'build',
    mode: 'play',
    wantsEdit: false,
    isSlice: false,
    snapshotId: undefined,
    scenario: null,
  };
  const view = renderHook((options: Parameters<typeof usePlayerSaves>[0]) => usePlayerSaves(options), {
    initialProps: base,
  });
  const client = view.result.current;
  expect(lifecycle.start).toHaveBeenCalledTimes(1);
  view.rerender({ ...base, mode: 'edit', wantsEdit: true });
  expect(view.result.current).toBe(client);
  expect(lifecycle.suspend).toHaveBeenCalledTimes(1);
  view.rerender(base);
  expect(view.result.current).toBe(client);
  expect(lifecycle.start).toHaveBeenCalledTimes(2);
  view.unmount();
});

it('stops solo save syncing in rooms and resumes with the same client on exit', () => {
  lifecycle.start.mockClear();
  lifecycle.suspend.mockClear();
  const base: Parameters<typeof usePlayerSaves>[0] = {
    userId: 'user',
    gameId: 'game',
    branch: 'main',
    buildId: 'build',
    mode: 'play',
    wantsEdit: false,
    isSlice: false,
    snapshotId: undefined,
    scenario: null,
  };
  const view = renderHook<ReturnType<typeof usePlayerSaves>, Parameters<typeof usePlayerSaves>[0]>(usePlayerSaves, {
    initialProps: { ...base, roomId: 'room' },
  });
  const client = view.result.current;
  expect(lifecycle.start).not.toHaveBeenCalled();

  view.rerender(base);
  expect(view.result.current).toBe(client);
  expect(lifecycle.start).toHaveBeenCalledOnce();

  view.rerender({ ...base, roomId: 'another-room' });
  expect(view.result.current).toBe(client);
  expect(lifecycle.suspend).toHaveBeenCalledOnce();

  view.rerender(base);
  expect(view.result.current).toBe(client);
  expect(lifecycle.start).toHaveBeenCalledTimes(2);
  view.unmount();
});

it('does not dispose the save client during StrictMode effect replay', async () => {
  await act(async () => undefined);
  lifecycle.dispose.mockClear();
  const view = renderHook(
    () =>
      usePlayerSaves({
        userId: 'user',
        gameId: 'game',
        branch: 'main',
        buildId: 'build',
        mode: 'play',
        wantsEdit: false,
        isSlice: false,
        snapshotId: undefined,
        scenario: null,
      }),
    { wrapper: ({ children }: PropsWithChildren) => createElement(StrictMode, null, children) },
  );
  await act(async () => undefined);
  expect(lifecycle.dispose).not.toHaveBeenCalled();
  view.unmount();
  await waitFor(() => expect(lifecycle.dispose).toHaveBeenCalledOnce());
});

it.each([
  { isSlice: false, snapshotId: undefined, scenario: null, mode: 'edit' as const, wantsEdit: true },
  { isSlice: true, snapshotId: undefined, scenario: null },
  { isSlice: false, snapshotId: 'snapshot', scenario: null },
  { isSlice: false, snapshotId: undefined, scenario: 'review' },
])('does not start player saves for an isolated preview %#', (isolation) => {
  lifecycle.start.mockClear();
  const view = renderHook(() =>
    usePlayerSaves({
      userId: 'user',
      gameId: 'game',
      branch: 'main',
      buildId: 'build',
      mode: 'play',
      wantsEdit: false,
      ...isolation,
    }),
  );
  expect(lifecycle.start).not.toHaveBeenCalled();
  view.unmount();
});
