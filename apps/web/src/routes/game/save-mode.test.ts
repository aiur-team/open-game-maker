import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useSaveAwareMode } from './save-mode';
import { playSaveScope } from './save-branch';

const noArena = { active: false, pending: 0, recoveryRequired: false, close: vi.fn() };

it('does not enter edit mode until the final checkpoint has succeeded', async () => {
  let finish!: (saved: boolean) => void;
  const checkpoint = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const setSearchParams = vi.fn();
  const setMenuOpen = vi.fn();
  const view = renderHook(() =>
    useSaveAwareMode({
      mode: 'play',
      canCreate: true,
      canEdit: true,
      roomPeer: false,
      role: undefined,
      phase: undefined,
      session: undefined,
      arena: noArena,
      checkpoint,
      searchParams: new URLSearchParams(),
      setSearchParams,
      setMenuOpen,
      suppressMenuStart: { current: false },
      scopePending: false,
      onPlay: vi.fn(),
    }),
  );
  const pending = view.result.current.requestMode('edit');
  expect(setSearchParams).not.toHaveBeenCalled();
  finish(false);
  expect(await pending).toBe(false);
  expect(setSearchParams).not.toHaveBeenCalled();
  const second = view.result.current.requestMode('edit');
  finish(true);
  expect(await second).toBe(true);
  expect(setSearchParams).toHaveBeenCalledWith(expect.any(URLSearchParams), { replace: true });
  expect(setMenuOpen).toHaveBeenCalledWith(false);
  view.unmount();
});

it('waits to enter play until the save branch lookup settles', async () => {
  const setSearchParams = vi.fn();
  const onPlay = vi.fn();
  const options = {
    mode: 'edit' as const,
    canCreate: true,
    canEdit: true,
    roomPeer: false,
    role: undefined,
    phase: undefined,
    session: undefined,
    arena: noArena,
    checkpoint: async () => true,
    searchParams: new URLSearchParams(),
    setSearchParams,
    setMenuOpen: vi.fn(),
    suppressMenuStart: { current: false },
    scopePending: true,
    onPlay,
  };
  const view = renderHook((scopePending: boolean) => useSaveAwareMode({ ...options, scopePending }), {
    initialProps: true,
  });
  expect(await view.result.current.requestMode('play')).toBe(false);
  expect(onPlay).not.toHaveBeenCalled();
  expect(setSearchParams).not.toHaveBeenCalled();
  view.rerender(false);
  expect(await view.result.current.requestMode('play')).toBe(true);
  expect(onPlay).toHaveBeenCalledOnce();
  expect(setSearchParams).toHaveBeenCalledOnce();
  view.unmount();
});

it('lets a game without saves enter play while its branch lookup is still pending', async () => {
  const scope = playSaveScope(undefined, false, false, true);
  const setSearchParams = vi.fn();
  const onPlay = vi.fn();
  const view = renderHook(() =>
    useSaveAwareMode({
      mode: 'edit',
      canCreate: true,
      canEdit: true,
      roomPeer: false,
      role: undefined,
      phase: undefined,
      session: undefined,
      arena: noArena,
      checkpoint: async () => true,
      searchParams: new URLSearchParams(),
      setSearchParams,
      setMenuOpen: vi.fn(),
      suppressMenuStart: { current: false },
      scopePending: scope.pending,
      onPlay,
    }),
  );
  expect(scope.freeze).toBe(true);
  expect(await view.result.current.requestMode('play')).toBe(true);
  expect(onPlay).toHaveBeenCalledOnce();
  expect(setSearchParams).toHaveBeenCalledOnce();
  view.unmount();
});
