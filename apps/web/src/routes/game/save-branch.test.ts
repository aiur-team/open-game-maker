import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useEffect } from 'react';

import {
  frameSaveScope,
  playSaveScope,
  rememberMainSaveBranch,
  saveBranchScope,
  useSaveBranchScope,
} from './save-branch';

afterEach(() => localStorage.clear());

it('does not remount an isolated frame when branch lookup completes or times out', () => {
  const mount = vi.fn();
  const view = renderHook(
    ({ isolated, branch, unavailable, saves }) => {
      const {
        branch: frameBranch,
        unavailable: frameUnavailable,
        saves: frameSaves,
      } = frameSaveScope(isolated, branch, unavailable, saves);
      useEffect(() => {
        mount();
      }, [frameBranch, frameUnavailable, frameSaves]);
    },
    {
      initialProps: {
        isolated: true,
        branch: undefined as string | undefined,
        unavailable: false,
        saves: undefined as object | undefined,
      },
    },
  );
  expect(mount).toHaveBeenCalledTimes(1);
  view.rerender({ isolated: true, branch: undefined, unavailable: true, saves: undefined });
  view.rerender({ isolated: true, branch: 'main', unavailable: false, saves: {} });
  expect(mount).toHaveBeenCalledTimes(1);
  view.rerender({ isolated: false, branch: 'main', unavailable: false, saves: {} });
  expect(mount).toHaveBeenCalledTimes(2);
  view.unmount();
});

it('allows a game without saves to enter play while branch lookup is pending', () => {
  expect(playSaveScope(undefined, false, false, true)).toEqual({ pending: false, freeze: true });
  expect(playSaveScope(undefined, false, true, true)).toEqual({ pending: true, freeze: false });
  expect(playSaveScope(undefined, false, false, false)).toEqual({ pending: false, freeze: false });
});

it('eventually makes an unresponsive branch lookup unavailable and still accepts a later recovery', () => {
  vi.useFakeTimers();
  try {
    const initial: Parameters<typeof useSaveBranchScope>[0] = {
      gameId: 'game',
      userId: 'user',
      branch: 'branch_main',
      canInspect: true,
      branches: undefined,
      isError: false,
    };
    const view = renderHook((options: Parameters<typeof useSaveBranchScope>[0]) => useSaveBranchScope(options), {
      initialProps: initial,
    });
    expect(view.result.current.unavailable).toBe(false);
    act(() => vi.advanceTimersByTime(10_000));
    expect(view.result.current.unavailable).toBe(true);
    view.rerender({ ...initial, branches: [{ id: 'branch_main', name: 'main' }] });
    expect(view.result.current).toMatchObject({ branch: 'main', unavailable: false });
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it('uses the same durable scope for the main name and its verified ID across offline reloads', () => {
  const branches = [
    { id: 'branch_main', name: 'main' },
    { id: 'branch_side', name: 'side' },
  ];
  rememberMainSaveBranch('game', branches);
  expect(saveBranchScope('game', 'main', undefined)).toBe('main');
  expect(saveBranchScope('game', 'branch_main', undefined)).toBe('main');
  expect(saveBranchScope('game', 'branch_side', undefined)).toBe('branch_side');
  expect(saveBranchScope('another-game', 'branch_main', undefined)).toBeUndefined();
});

it('does not guess an unknown branch ID while the API and stored mapping are unavailable', () => {
  expect(saveBranchScope('game', 'branch_unknown', undefined)).toBeUndefined();
});

it('keeps an unscoped running session stable if branch lookup later recovers', () => {
  const initial: Parameters<typeof useSaveBranchScope>[0] = {
    gameId: 'game',
    userId: 'user',
    branch: 'branch_main',
    canInspect: true,
    branches: undefined,
    isError: true,
  };
  const view = renderHook((options: Parameters<typeof useSaveBranchScope>[0]) => useSaveBranchScope(options), {
    initialProps: initial,
  });
  expect(view.result.current.unavailable).toBe(true);
  act(() => view.result.current.freeze());
  const recovered = { ...initial, branches: [{ id: 'branch_main', name: 'main' }], isError: false };
  view.rerender(recovered);
  expect(view.result.current).toMatchObject({ branch: undefined, unavailable: true });
  act(() => view.result.current.reset());
  view.rerender(recovered);
  expect(view.result.current).toMatchObject({ branch: 'main', unavailable: false });
  view.unmount();
});

it('uses a recovered branch if no fallback session has started yet', () => {
  const initial: Parameters<typeof useSaveBranchScope>[0] = {
    gameId: 'game',
    userId: 'user',
    branch: 'branch_main',
    canInspect: true,
    branches: undefined,
    isError: true,
  };
  const view = renderHook((options: Parameters<typeof useSaveBranchScope>[0]) => useSaveBranchScope(options), {
    initialProps: initial,
  });
  view.rerender({ ...initial, branches: [{ id: 'branch_main', name: 'main' }], isError: false });
  expect(view.result.current).toMatchObject({ branch: 'main', unavailable: false });
  view.unmount();
});
