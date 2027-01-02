import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { SaveData } from '@ogm/contracts/browser';
import type { GameFrameController } from '../../features/editor/frame';
import { useAwayPause } from './away-pause';

/** A game in play unless told otherwise; `{}` is a game that never says (#4945). */
export function fakeFrame(said: { inPlay?: boolean } = { inPlay: true }) {
  const saveListeners = new Set<(save: SaveData<unknown>) => void>();
  const frame = {
    state: () => said,
    pause: vi.fn(),
    resume: vi.fn(),
    restoreSave: vi.fn(),
    onSaveWrite: vi.fn((callback: (save: SaveData<unknown>) => void) => {
      saveListeners.add(callback);
      return () => saveListeners.delete(callback);
    }),
    observeSaveWrite: vi.fn((callback: (save: SaveData<unknown>) => void) => {
      saveListeners.add(callback);
      return () => saveListeners.delete(callback);
    }),
  };
  const write = (save: SaveData<unknown> & { reason?: string }) => {
    for (const listener of saveListeners) listener(save);
  };
  return { frame, said, controller: frame as unknown as GameFrameController, write };
}

export function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

type Props = Parameters<typeof useAwayPause>[0];

export function mount(props: Partial<Props> & Pick<Props, 'frame'>) {
  const openMenu = vi.fn();
  const initial: Props = { gameId: 'game', buildId: 'b1', solo: true, menuOpen: false, openMenu, ...props };
  const hook = renderHook((current: Props) => useAwayPause(current), { initialProps: initial });
  return { ...hook, openMenu, initial };
}
