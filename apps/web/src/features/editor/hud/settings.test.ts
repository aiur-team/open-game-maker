import { beforeEach, describe, expect, it } from 'vitest';

import { loadSettings, saveSettings } from './settings';

beforeEach(() => localStorage.clear());

describe('player settings', () => {
  it('defaults haptics on and persists the opt-out', () => {
    localStorage.clear();
    expect(loadSettings().haptics).toBe(true);
    saveSettings({ ...loadSettings(), haptics: false });
    expect(loadSettings().haptics).toBe(false);
  });
  it('falls back safely from malformed storage and honors first-run reduced motion', () => {
    localStorage.setItem('ogm.settings', '{bad json');
    expect(loadSettings(localStorage, () => true)).toEqual({
      mute: false,
      volume: 1,
      musicVolume: 1,
      haptics: true,
      textScale: 1,
      reduceMotion: true,
      reduceFlash: false,
      shakeStrength: 1,
      effectIntensity: 1,
    });
  });

  it('persists bounded settings and reads them without consulting media defaults again', () => {
    saveSettings({ mute: true, volume: 4, textScale: 0.2, reduceMotion: false });

    expect(loadSettings(localStorage, () => true)).toEqual({
      mute: true,
      volume: 1,
      musicVolume: 1,
      haptics: true,
      textScale: 0.75,
      reduceMotion: false,
      reduceFlash: false,
      shakeStrength: 1,
      effectIntensity: 1,
    });
  });

  it('keeps normalized settings usable when device storage rejects writes', () => {
    const storage = {
      setItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;

    expect(saveSettings({ mute: true, volume: 4, textScale: 0.2, reduceMotion: false }, storage)).toEqual({
      mute: true,
      volume: 1,
      musicVolume: 1,
      haptics: true,
      textScale: 0.75,
      reduceMotion: false,
      reduceFlash: false,
      shakeStrength: 1,
      effectIntensity: 1,
    });
  });
  it('persists the flash, shake and effect settings within bounds', () => {
    saveSettings({
      mute: false,
      volume: 1,
      textScale: 1,
      reduceMotion: false,
      reduceFlash: true,
      shakeStrength: 3,
      effectIntensity: 0.4,
    });
    expect(loadSettings()).toMatchObject({ reduceFlash: true, shakeStrength: 1, effectIntensity: 0.4 });
  });
  it('persists a separate music level and upgrades older preferences', () => {
    localStorage.setItem(
      'ogm.settings',
      JSON.stringify({ mute: false, volume: 0.4, textScale: 1, reduceMotion: false }),
    );
    expect(loadSettings()).toMatchObject({ volume: 0.4, musicVolume: 0.4 });
    saveSettings({ ...loadSettings(), musicVolume: 0.25 });
    expect(loadSettings()).toMatchObject({ volume: 0.4, musicVolume: 0.25 });
  });
});
