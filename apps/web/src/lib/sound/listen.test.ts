import { beforeEach, expect, it, vi } from 'vitest';

import { FakeAudioContext } from '../../test/audio-mock';

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});

async function load() {
  const { listen, playSong } = await import('./listen');
  const context = FakeAudioContext.last!;
  const connected = vi.spyOn(context, 'createMediaElementSource');
  /* The groups for music and for all else come last, then one level for each element. */
  const [music, sounds] = context.gains.slice(-2);
  return { listen, playSong, context, connected, music: music!, sounds: sounds!, level: () => context.gains.at(-1)! };
}
const loud = { lufs: -8.9, peak: -0.1 };

it('plays a track as loud as the game will', async () => {
  const { listen, music, sounds, level } = await load();
  const element = new Audio();
  listen(element, 'music', loud);
  expect(level().gain.value).toBeCloseTo(0.45 * 0.442, 3);
  expect(level().connect).toHaveBeenLastCalledWith(music);
  listen(element, 'sfx', { peak: -3.8 });
  expect(level().gain.value).toBeCloseTo(0.8 * 1.303, 3);
  expect(level().connect).toHaveBeenLastCalledWith(sounds);
});

/* A browser throws when an element is connected again, and the list plays every track on one element. */
it('connects an element once, also after ten tracks', async () => {
  const { listen, connected } = await load();
  const element = new Audio();
  for (let track = 0; track < 10; track++) listen(element, 'music', loud);
  expect(connected).toHaveBeenCalledOnce();
});

it('is silent for a player who muted, and follows the volume from then on', async () => {
  localStorage.setItem('ogm.settings', JSON.stringify({ mute: true, volume: 0.8, musicVolume: 0.5 }));
  const { music, sounds } = await load();
  expect([music.gain.value, sounds.gain.value]).toEqual([0, 0]);
  const change = (detail: object) => window.dispatchEvent(new CustomEvent('ogm:player-settings', { detail }));
  const last = () => [music, sounds].map(({ gain }) => gain.setTargetAtTime.mock.lastCall?.[0]);
  change({ mute: false, volume: 0.8, musicVolume: 0.5 });
  expect(last()).toEqual([0.5, 0.8]);
  change({ mute: true, volume: 0.8, musicVolume: 0.5 });
  expect(last()).toEqual([0, 0]);
});

it('plays a whole song round its loop, as loud as the game will, until it is told to stop', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(8))),
  );
  const { playSong, context, music, level } = await load();
  const request = new AbortController();
  await playSong('/song.wav', { sound: loud, vol: 0.5, loop: [2, 8] }, request.signal);
  const song = context.sources.at(-1)!;
  expect(song).toMatchObject({ loop: true, loopStart: 2, loopEnd: 8 });
  expect(song.start).toHaveBeenCalledOnce();
  expect(level().connect).toHaveBeenLastCalledWith(music);
  expect(level().gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(0.45 * 0.442 * 0.5, 3);
  expect(song.stop).not.toHaveBeenCalled();
  request.abort();
  expect(level().gain.setTargetAtTime.mock.lastCall![0]).toBe(0);
  expect(song.stop).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});

it('starts nothing when the song is no longer wanted once it is here, and says when it cannot be had', async () => {
  const { playSong, context } = await load();
  const request = new AbortController();
  context.decodeAudioData.mockImplementationOnce(async () => {
    request.abort();
    return { duration: 1 };
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Uint8Array(8))),
  );
  await playSong('/song.wav', {}, request.signal);
  expect(context.sources.every(({ start }) => start.mock.calls.length === 0)).toBe(true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 404 })),
  );
  await expect(playSong('/song.wav', {}, new AbortController().signal)).rejects.toThrow('HTTP 404');
  vi.unstubAllGlobals();
});
