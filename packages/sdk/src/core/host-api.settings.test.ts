import type { PlayerSettings } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { SdkHostApi } from './host-api.js';

const settings = (musicVolume: number) =>
  ({ mute: false, volume: 0.8, musicVolume, haptics: true, textScale: 1, reduceMotion: false }) as PlayerSettings;

// The host sends settings once after ready. Games subscribe after loading their assets, seconds later; without a
// replay they never learn the editor's musicVolume 0 and their music plays over the editor soundtrack.
it('gives a late subscriber the settings the host already sent, then every change', () => {
  const host = new SdkHostApi(vi.fn(), () => undefined);
  const early = vi.fn();
  host.settings.onChange(early);
  expect(early).not.toHaveBeenCalled();
  host.updateSettings(settings(0));

  const late = vi.fn();
  const stop = host.settings.onChange(late);
  expect(late).toHaveBeenCalledTimes(1);
  expect(late).toHaveBeenLastCalledWith(settings(0));

  host.updateSettings(settings(0.3));
  expect(late).toHaveBeenLastCalledWith(settings(0.3));
  expect(early).toHaveBeenCalledTimes(2);
  stop();
  host.updateSettings(settings(1));
  expect(late).toHaveBeenCalledTimes(2);
});
