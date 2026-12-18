import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { loadSettings, saveSettings } from '../editor/hud/settings';
import { loadGameSettings, useGameSettings } from './useGameSettings';

beforeEach(() => localStorage.clear());

// #3405: a game's Accessibility text size is that game's alone; the app's Text size lives in app Settings.
describe('per-game text size', () => {
  it('a game starts at its own default, not the app text size', () => {
    saveSettings({ ...loadSettings(), textScale: 1.5 });
    const { result } = renderHook(() => useGameSettings('blobs'));
    expect(result.current[0].textScale).toBe(1);
    expect(loadGameSettings('blobs').textScale).toBe(1);
  });

  it('changing a game text size leaves the app and other games alone', () => {
    const { result } = renderHook(() => useGameSettings('blobs'));
    act(() => result.current[1]({ textScale: 1.75 }));
    expect(result.current[0].textScale).toBe(1.75);
    expect(loadSettings().textScale).toBe(1);
    expect(loadGameSettings('blobs').textScale).toBe(1.75);
    expect(loadGameSettings('goblin-cellar').textScale).toBe(1);
  });

  it('other settings from the game menu still save for every screen', () => {
    const { result } = renderHook(() => useGameSettings('blobs'));
    act(() => result.current[1]({ reduceFlash: true }));
    expect(loadSettings().reduceFlash).toBe(true);
    expect(result.current[0].reduceFlash).toBe(true);
  });

  it('follows a change made in another tab', () => {
    const { result } = renderHook(() => useGameSettings('blobs'));
    localStorage.setItem('ogm.game-text-scale.blobs', '1.25');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'ogm.game-text-scale.blobs' }));
    });
    expect(result.current[0].textScale).toBe(1.25);
  });

  it('ignores a stored value outside the slider range', () => {
    localStorage.setItem('ogm.game-text-scale.blobs', '9');
    expect(loadGameSettings('blobs').textScale).toBe(1);
  });
});
