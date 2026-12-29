import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { playingEffect, playingMusic, reportPlaying } from './now-playing.js';

const floors = { control: 'music.floors', pick: 't1:example-pack/cave@1' };
const boss = { control: 'music.boss', pick: 't1:example-pack/king@1' };
const sword = (pick: string) => ({ control: 'sfx.sword', pick });

let stop = () => {};
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stop();
  playingMusic();
  vi.useRealTimers();
});
function listen() {
  const send = vi.fn();
  stop = reportPlaying(send);
  return send;
}

it('says the same song once, and each new one with its gain and loop', () => {
  const send = listen();
  expect(send).not.toHaveBeenCalled();
  playingMusic(floors);
  playingMusic({ ...floors });
  vi.advanceTimersByTime(1_000);
  playingMusic(floors);
  expect(send).toHaveBeenCalledExactlyOnceWith({ music: floors });
  playingMusic({ ...boss, missing: true }, { vol: 0.5, loop: [2, 8] });
  expect(send).toHaveBeenLastCalledWith({ music: { ...boss, missing: true, vol: 0.5, loop: [2, 8] } });
  vi.advanceTimersByTime(1_000);
  playingMusic();
  expect(send).toHaveBeenLastCalledWith({ music: null });
  expect(send).toHaveBeenCalledTimes(3);
});

it('begins with the song that plays already', () => {
  playingMusic(floors);
  expect(listen()).toHaveBeenCalledExactlyOnceWith({ music: floors });
});

it('gathers a fight’s effects into four messages a second, each effect once', () => {
  const send = listen();
  for (let hit = 0; hit < 20; hit += 1) {
    playingEffect(sword(hit % 2 ? 'quick' : 'heavy'));
    vi.advanceTimersByTime(50);
  }
  expect(send.mock.calls.length).toBeLessThanOrEqual(4);
  expect(send).toHaveBeenLastCalledWith({ music: null, effects: [sword('heavy'), sword('quick')] });
  vi.advanceTimersByTime(5_000);
  const { length } = send.mock.calls;
  vi.advanceTimersByTime(5_000);
  expect(send).toHaveBeenCalledTimes(length);
});

it('keeps nothing of what played while nobody listened', () => {
  playingEffect(sword('quick'));
  const send = listen();
  expect(send).not.toHaveBeenCalled();
  stop();
  playingMusic(boss);
  vi.advanceTimersByTime(1_000);
  expect(send).not.toHaveBeenCalled();
});
