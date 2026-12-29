import { expect, it, vi } from 'vitest';

import { applyVolumes } from './volumes.js';

const settings = { mute: false, volume: 0.75, musicVolume: 0.25, textScale: 1, reduceMotion: false };

it('gives an engine that tells music from effects both levels, and leaves the output only the mute', () => {
  const output = { setVolume: vi.fn() };
  const setVolumes = vi.fn();
  applyVolumes({ ...settings, mute: true }, output, setVolumes);
  expect(setVolumes).toHaveBeenLastCalledWith(0.25, 0.75);
  expect(output.setVolume).toHaveBeenLastCalledWith({ ...settings, mute: true, volume: 1 });
  /* A host without a music level: music follows the one volume. */
  applyVolumes({ ...settings, musicVolume: undefined }, output, setVolumes);
  expect(setVolumes).toHaveBeenLastCalledWith(0.75, 0.75);
});

it('keeps the one volume for an engine that cannot tell them apart', () => {
  const output = { setVolume: vi.fn() };
  applyVolumes(settings, output);
  expect(output.setVolume).toHaveBeenLastCalledWith(settings);
});
