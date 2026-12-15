import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useSaveAwareMode } from './save-mode';
import { playSaveScope } from './save-branch';

const noArena = { active: false, pending: 0, recoveryRequired: false, close: vi.fn() };

it('does not enter edit mode until the final checkpoint has succeeded', async () => {
  let finish!: (saved: boolean) => void;
  const checkpoint = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const setMode = vi.fn();
  const setMenuOpen = vi.fn();
  const view = renderHook(() =>
    useSaveAwareMode({
      mode: 'play',
      canEdit: true,
      openingScene: false,
      role: undefined,
      phase: undefined,
      session: undefined,
      arena: noArena,
      checkpoint,
      setMode,
      setMenuOpen,
      suppressMenuStart: { current: false },
      scopePending: false,
    }),
  );
  const pending = view.result.current.requestMode('edit');
  expect(setMode).not.toHaveBeenCalled();
  finish(false);
  expect(await pending).toBe(false);
  expect(setMode).not.toHaveBeenCalled();
  const second = view.result.current.requestMode('edit');
  finish(true);
  expect(await second).toBe(true);
  expect(setMode).toHaveBeenCalledWith('edit');
  expect(setMenuOpen).toHaveBeenCalledWith(false);
  view.unmount();
});

it('waits to enter play until the save branch lookup settles', async () => {
  const setMode = vi.fn();
  const options = {
    mode: 'edit' as const,
    canEdit: true,
    openingScene: false,
    role: undefined,
    phase: undefined,
    session: undefined,
    arena: noArena,
    checkpoint: async () => true,
    setMode,
    setMenuOpen: vi.fn(),
    suppressMenuStart: { current: false },
    scopePending: true,
  };
  const view = renderHook((scopePending: boolean) => useSaveAwareMode({ ...options, scopePending }), {
    initialProps: true,
  });
  expect(await view.result.current.requestMode('play')).toBe(false);
  expect(setMode).not.toHaveBeenCalled();
  view.rerender(false);
  expect(await view.result.current.requestMode('play')).toBe(true);
  expect(setMode).toHaveBeenCalledWith('play');
  view.unmount();
});

it('lets a game without saves enter play while its branch lookup is still pending', async () => {
  const scope = playSaveScope(undefined, false, false, true);
  const setMode = vi.fn();
  const freezeScope = vi.fn();
  const view = renderHook(() =>
    useSaveAwareMode({
      mode: 'edit',
      canEdit: true,
      openingScene: false,
      role: undefined,
      phase: undefined,
      session: undefined,
      arena: noArena,
      checkpoint: async () => true,
      setMode,
      setMenuOpen: vi.fn(),
      suppressMenuStart: { current: false },
      scopePending: scope.pending,
      freezeScope,
    }),
  );
  expect(scope.freeze).toBe(true);
  expect(await view.result.current.requestMode('play')).toBe(true);
  expect(freezeScope).toHaveBeenCalledOnce();
  expect(setMode).toHaveBeenCalledWith('play');
  view.unmount();
});
