import { afterEach, expect, it, vi } from 'vitest';

import { createAudio } from './index.js';
import { reportPlaying } from './now-playing.js';
import { FakeWindow, asWindow } from './test/fake-audio.js';

afterEach(() => vi.unstubAllGlobals());

it('tells what the handheld mixer plays, and keeps the place from it', async () => {
  const mixer = {
    load: vi.fn(async () => {}),
    play: vi.fn(() => 1),
    music: vi.fn(),
    stopAll: vi.fn(),
    setGain: vi.fn(),
    stats: () => ({ sfxBytes: 0, voices: 0, streams: 0, musicPlaying: true }),
  };
  vi.stubGlobal('ogm', { audio: mixer });
  const audio = createAudio({ rng: () => 0.5, win: asWindow(new FakeWindow()) });
  const send = vi.fn();
  const stop = reportPlaying(send);
  const floors = { control: 'music.floors', pick: 't1:example-pack/cave@1' };
  const swing = { control: 'sfx.sword', pick: 't1:example-pack/swing@1' };
  audio.music('cave', { vol: 0.5, slot: floors });
  expect(send).toHaveBeenLastCalledWith({ music: { ...floors, vol: 0.5 } });
  expect(mixer.music).toHaveBeenLastCalledWith('cave', { vol: 0.5 });
  audio.play('swing', { pitch: 0, slot: swing });
  await vi.waitFor(() => expect(mixer.play).toHaveBeenLastCalledWith('swing', { rate: 1 }));
  await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith({ music: { ...floors, vol: 0.5 }, effects: [swing] }));
  audio.stop();
  await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith({ music: null }));
  stop();
  audio.dispose();
});
