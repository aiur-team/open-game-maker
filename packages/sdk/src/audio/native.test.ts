import { afterEach, describe, expect, it, vi } from 'vitest';

import { SeededRng } from '../core/rng.js';
import { createAudio } from './index.js';
import type { OgmAudioNative } from './native.js';
import { FakeAudioContext, FakeWindow, asAudioBuffer, asWindow, contextConstructor } from './test/fake-audio.js';

function fakeMixer() {
  let streams = 0;
  return {
    hz: 22_050,
    currentTime: 0,
    load: vi.fn<(id: string, path: string) => Promise<void>>().mockResolvedValue(undefined),
    loadPcm: vi.fn<OgmAudioNative['loadPcm']>(),
    play: vi.fn<OgmAudioNative['play']>(() => 1),
    stop: vi.fn(),
    stopAll: vi.fn(),
    music: vi.fn<OgmAudioNative['music']>((path) => {
      streams = path === null ? 0 : 1;
    }),
    setGain: vi.fn(),
    duck: vi.fn(),
    stats: vi.fn(() => ({ sfxBytes: 0, voices: 0, streams, musicPlaying: streams > 0 })),
  } satisfies OgmAudioNative;
}

function setup() {
  const mixer = fakeMixer();
  const logger = { warn: vi.fn() };
  const random = vi.fn(() => 0);
  const loader = {
    audio: vi.fn(async () => {
      throw new Error('mini must not decode through Web Audio');
    }),
    resolve: (id: string) => ({ url: `audio/${id}.mp3` }),
  };
  vi.stubGlobal('ogm', { audio: mixer });
  const audio = createAudio({ rng: random, loader, logger, win: asWindow(new FakeWindow()) });
  return { audio, mixer, loader, logger, random };
}

describe('handheld SDK audio', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('plays preloaded and on-demand MP3 samples through the mixer', async () => {
    const { audio, mixer, loader } = setup();
    await audio.unlock();
    mixer.currentTime = 2;
    expect(audio.context.state).toBe('running');
    expect(audio.context.currentTime).toBe(2);
    expect(audio.status()).toBe('on');
    const status = vi.fn();
    audio.onStatus(status);
    expect(status).toHaveBeenCalledExactlyOnceWith('on');

    await audio.preload(['hit', 'hit']);
    expect(mixer.load).toHaveBeenCalledExactlyOnceWith('hit', 'audio/hit.mp3');
    const handle = audio.play('hit', { pitch: 0, vol: 0.5, bus: 'voice', pan: -1, at: 3 });
    audio.play('other');
    await vi.waitFor(() => expect(mixer.play).toHaveBeenCalledTimes(2));
    expect(mixer.play).toHaveBeenNthCalledWith(1, 'hit', { rate: 1, vol: 0.5, bus: 'voice', pan: -1, at: 3 });
    expect(mixer.load).toHaveBeenNthCalledWith(2, 'other', 'audio/other.mp3');
    expect(loader.audio).not.toHaveBeenCalled();

    handle?.stop();
    handle?.stop();
    expect(mixer.stop).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('preserves the browser facade’s seeded playback rates', async () => {
    const context = new FakeAudioContext();
    context.state = 'running';
    const browser = createAudio({
      rng: new SeededRng(42),
      loader: { audio: async () => asAudioBuffer(context.decoded) },
      win: asWindow(new FakeWindow()),
      AudioContextCtor: contextConstructor(context),
    });
    const mixer = fakeMixer();
    vi.stubGlobal('ogm', { audio: mixer });
    const handheld = createAudio({ rng: new SeededRng(42), resolveUrl: (id) => `${id}.mp3` });
    await Promise.all([browser.preload(['hit']), handheld.preload(['hit'])]);
    for (let i = 0; i < 3; i += 1) {
      browser.play('hit', { rate: 2 });
      handheld.play('hit', { rate: 2 });
    }
    await vi.waitFor(() => expect(mixer.play).toHaveBeenCalledTimes(3));
    expect(mixer.load).toHaveBeenCalledExactlyOnceWith('hit', 'hit.mp3');
    expect(mixer.play.mock.calls.map(([, options]) => options?.rate)).toEqual(
      context.sources.map((source) => source.playbackRate.value),
    );
    browser.dispose();
  });

  it('chooses distinct consecutive samples and caches ZzFX PCM without pitch jitter', async () => {
    const { audio, mixer } = setup();
    expect(audio.playOneOf([])).toBeNull();
    audio.playOneOf(['one', 'one', 'two']);
    audio.playOneOf(['one', 'two']);
    await vi.waitFor(() => expect(mixer.play).toHaveBeenCalledTimes(2));
    expect(mixer.play.mock.calls.map((call) => call[0])).toEqual(['one', 'two']);

    audio.zzfx([1, 0.05, 220], { vol: 0.5, bus: 'amb' });
    audio.zzfx([1, 0.05, 220], { vol: 0.5, bus: 'amb' });
    expect(mixer.loadPcm).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.any(Float32Array), 44_100);
    const [key] = mixer.loadPcm.mock.calls[0]!;
    expect(mixer.play.mock.calls.slice(2)).toEqual([
      [key, { vol: 0.5, bus: 'amb' }],
      [key, { vol: 0.5, bus: 'amb' }],
    ]);
  });

  it('skips a synth that exceeds the budget and keeps cached effects playable', () => {
    const { audio, logger, mixer, random } = setup();
    const cached = [1, 0.05, 220];
    const rejected = [1, 0.05, 330];
    const error = Object.assign(new RangeError('over budget'), { name: 'AudioBudgetError' });
    audio.zzfx(cached);
    const stats = { sfxBytes: 4 * 1024 * 1024, voices: 0, streams: 0, musicPlaying: false };
    mixer.stats.mockReturnValue(stats);
    mixer.loadPcm.mockImplementationOnce(() => {
      throw error;
    });

    audio.zzfx(rejected);
    audio.zzfx(rejected);
    audio.zzfx(cached);

    const [cachedKey] = mixer.loadPcm.mock.calls[0]!;
    const [rejectedKey, rejectedPcm] = mixer.loadPcm.mock.calls[1]!;
    expect(mixer.loadPcm).toHaveBeenCalledTimes(2);
    expect(random).toHaveBeenCalledTimes(2);
    expect(mixer.play.mock.calls.map(([key]) => key)).toEqual([cachedKey, cachedKey]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('audio', rejectedKey, error);

    mixer.stats.mockReturnValue({ ...stats, sfxBytes: 2 * 1024 * 1024 });
    audio.zzfx(rejected);
    audio.zzfx(rejected);

    expect(mixer.loadPcm).toHaveBeenCalledTimes(3);
    expect(mixer.loadPcm).toHaveBeenLastCalledWith(rejectedKey, rejectedPcm, 44_100);
    expect(random).toHaveBeenCalledTimes(2);
    expect(mixer.play.mock.calls.slice(2).map(([key]) => key)).toEqual([rejectedKey, rejectedKey]);
  });

  it('keeps rejected loads observable and stops pending playback on stop or dispose', async () => {
    const { audio, mixer } = setup();
    const error = Object.assign(new RangeError('over budget'), { name: 'AudioBudgetError' });
    mixer.load.mockRejectedValueOnce(error);
    await expect(audio.preload(['large'])).rejects.toBe(error);
    await expect(audio.preload(['large'])).resolves.toBeUndefined();
    expect(mixer.load).toHaveBeenCalledTimes(2);

    audio.play('cancelled')?.stop();
    audio.play('stopped');
    audio.stop();
    audio.play('disposed');
    audio.dispose();
    audio.dispose();
    await audio.preload(['cancelled', 'stopped', 'disposed']);
    expect(mixer.stopAll).toHaveBeenCalledTimes(2);
    expect(mixer.play).not.toHaveBeenCalled();
  });

  it('warns and allows preload to complete when an ordinary sample is unavailable', async () => {
    const { audio, logger, mixer } = setup();
    const missing = new TypeError('could not open bundle audio file');
    mixer.load.mockRejectedValueOnce(missing);

    await expect(audio.preload(['missing', 'present'])).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('audio', 'missing', missing);
    expect(mixer.load).toHaveBeenCalledWith('present', 'audio/present.mp3');
  });

  it('streams music, applies settings, and exposes supported music controls', async () => {
    const { audio, mixer, logger } = setup();
    const loop: [number, number] = [1, 2];
    audio.music('theme', { loop });
    audio.music('theme', { loop: [1, 2] });
    expect(mixer.music).toHaveBeenCalledExactlyOnceWith('audio/theme.mp3', { loop });
    expect(mixer.load).not.toHaveBeenCalled();
    audio.musicStems([{ id: 'first', gain: 0.5 }, { id: 'second' }], { vol: 0.5 });
    expect(mixer.music).toHaveBeenLastCalledWith('audio/first.mp3', { vol: 0.25 });
    expect(logger.warn).toHaveBeenCalledWith('musicStems: only the first stem plays on mini');

    mixer.setGain.mockClear();
    audio.applySettings({ mute: true, volume: 0.5, musicVolume: 0.25 });
    expect(mixer.setGain.mock.calls).toEqual([
      ['master', 0],
      ['sound', 0.5],
      ['music', 0.25],
    ]);
    expect(audio.status()).toBe('off');
    audio.relay(true);
    expect(mixer.stopAll).not.toHaveBeenCalled();
    audio.applySettings({ mute: false, volume: 0 });
    expect(mixer.setGain).toHaveBeenLastCalledWith('music', 0);
    audio.musicBus.duck(0.3);
    audio.musicBus.unduck();
    expect(mixer.duck.mock.calls).toEqual([
      [0.3, 0.08],
      [1, 0.25],
    ]);
    audio.musicBus.lowPass(400);
    audio.musicBus.lowPass(800);
    expect(logger.warn.mock.calls.filter(([msg]) => msg === 'ogm audio: lowPass ignored on mini')).toHaveLength(1);
    expect(() => audio.buses.sfx).toThrow('mini subset: audio.buses');
    await expect(audio.song({})).rejects.toThrow('song() is not available on the mini profile');
    await expect(audio.renderCue('theme')).rejects.toThrow('renderCue() is not available on the mini profile');
  });

  it('takes bundle files from manifest resolution while preserving custom relative URLs', async () => {
    const mixer = fakeMixer();
    vi.stubGlobal('ogm', { audio: mixer });
    const audio = createAudio({
      rng: () => 0,
      loader: {
        audio: async () => {
          throw new Error('Web Audio does not run on mini');
        },
        resolve: (id) => ({
          url: id === 'custom' ? 'custom/path.mp3' : `https://assets.test/g/a/${id}.mp3`,
          file: id === 'unsafe' ? '../outside.mp3' : `a/${id}.mp3`,
        }),
      },
      resolveUrl: (id) => `fallback/${id}.mp3`,
    });
    await audio.preload(['hit', 'custom', 'unsafe']);
    expect(mixer.load.mock.calls).toEqual([
      ['hit', 'a/hit.mp3'],
      ['custom', 'custom/path.mp3'],
      ['unsafe', 'fallback/unsafe.mp3'],
    ]);
    audio.music('theme');
    expect(mixer.music).toHaveBeenCalledExactlyOnceWith('a/theme.mp3', {});
  });

  it('warns once for each failing music asset and retries failed or closed streams', () => {
    const { audio, loader, logger, mixer } = setup();
    let assetAvailable = false;
    const missing = new Error('missing asset');
    vi.spyOn(loader, 'resolve').mockImplementation((id) => {
      if (id === 'missing' && !assetAvailable) throw missing;
      return { url: `audio/${id}.mp3` };
    });
    audio.music('missing');
    audio.music('missing');
    expect(mixer.music).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('audio', 'missing', missing);
    assetAvailable = true;
    audio.music('missing');
    expect(mixer.music).toHaveBeenLastCalledWith('audio/missing.mp3', {});

    const broken = new Error('MP3 cannot open');
    mixer.music.mockImplementationOnce(() => {
      throw broken;
    });
    audio.music('theme');
    expect(logger.warn).toHaveBeenLastCalledWith('audio', 'theme', broken);
    audio.music('theme');
    audio.music('theme');
    expect(mixer.music).toHaveBeenCalledTimes(3);
    mixer.stats.mockReturnValueOnce({ sfxBytes: 0, voices: 0, streams: 1, musicPlaying: false });
    audio.music('theme');
    expect(mixer.music).toHaveBeenCalledTimes(4);
  });

  it('updates the stop fade and starts revisited tracks at their loop', () => {
    const { audio, mixer } = setup();
    const loop: [number, number] = [1, 2];
    audio.music('theme', { loop });
    audio.music(null, { fade: 1.2 });
    audio.music(null, { fade: 0 });
    audio.music(null, { fade: 0 });
    audio.music('theme', { loop });
    expect(mixer.music.mock.calls).toEqual([
      ['audio/theme.mp3', { loop }],
      [null, { fade: 1.2 }],
      [null, { fade: 0 }],
      ['audio/theme.mp3', { loop, skipIntro: true }],
    ]);
  });
});
