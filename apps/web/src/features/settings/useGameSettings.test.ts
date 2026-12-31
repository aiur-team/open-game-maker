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

  it('follows a change made in another menu of the same page', () => {
    const { result: other } = renderHook(() => useGameSettings('goblin-cellar'));
    const { result: menu } = renderHook(() => useGameSettings('blobs'));
    const { result } = renderHook(() => useGameSettings('blobs'));
    act(() => menu.current[1]({ textScale: 1.75, reduceMotion: true }));
    expect(result.current[0]).toMatchObject({ textScale: 1.75, reduceMotion: true });
    expect(other.current[0]).toMatchObject({ textScale: 1, reduceMotion: true });
  });

  it('ignores a stored value outside the slider range', () => {
    localStorage.setItem('ogm.game-text-scale.blobs', '9');
    expect(loadGameSettings('blobs').textScale).toBe(1);
  });
});

/* #3402: a player's controller layout belongs to one game; Reset gives that game its own controls back. */
describe('per-game controller layout', () => {
  const layout = { version: 1 as const, portrait: { 'button:block': { x: 0.2, y: 0.2, size: 1.5 } } };

  it('saves for this game only, and touch side changes never clear it', () => {
    const { result } = renderHook(() => useGameSettings('blobs'));
    act(() => result.current[1]({ controllerLayout: layout }));
    act(() => result.current[1]({ touchSide: 'left' }));
    expect(result.current[0].controllerLayout).toEqual(layout);
    expect(loadGameSettings('blobs').controllerLayout).toEqual(layout);
    expect(loadGameSettings('goblin-cellar').controllerLayout).toBeUndefined();
  });

  it('Reset removes the stored layout', () => {
    const { result } = renderHook(() => useGameSettings('blobs'));
    act(() => result.current[1]({ controllerLayout: layout }));
    act(() => result.current[1]({ controllerLayout: undefined }));
    expect(result.current[0].controllerLayout).toBeUndefined();
    expect(localStorage.getItem('ogm.controller.blobs')).toBeNull();
  });

  it('a stored layout from a newer version or a broken one loads as the game’s own controls', () => {
    localStorage.setItem('ogm.controller.blobs', JSON.stringify({ ...layout, version: 2 }));
    expect(loadGameSettings('blobs').controllerLayout).toBeUndefined();
    localStorage.setItem('ogm.controller.blobs', '{');
    expect(loadGameSettings('blobs').controllerLayout).toBeUndefined();
  });
});
