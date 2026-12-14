import { expect, it } from 'vitest';

import { createAudio } from './index.js';
import { FakeAudioContext, FakeWindow, asWindow, contextConstructor } from './test/fake-audio.js';
import type { TrailerAudioCapture } from './trailer.js';

it('records requested sample and music assets at the capture clock without depending on audio unlock', () => {
  const capture: TrailerAudioCapture = { timeMs: 0, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({
    rng: () => 0.5,
    win: asWindow(win),
    AudioContextCtor: contextConstructor(context),
    loader: {
      audio: async () => {
        throw new Error('must not decode');
      },
      resolve: (id) => ({ url: `/assets/${id}.ogg` }),
    },
  });
  audio.music('theme', { vol: 0.5 });
  capture.timeMs = 1200;
  audio.play('clear', { vol: 0.75, pitch: 0 });
  capture.timeMs = 2000;
  audio.music(null);
  expect(capture.events).toEqual([
    { type: 'music', timeMs: 0, id: 'theme', url: '/assets/theme.ogg', gain: 0.5, fade: 1.2 },
    {
      type: 'sample',
      timeMs: 1200,
      id: 'clear',
      url: '/assets/clear.ogg',
      gain: expect.closeTo(0.6),
      rate: 1,
      captureId: 1,
    },
    { type: 'music-stop', timeMs: 2000, fade: 1.2 },
  ]);
  expect(context.sources).toHaveLength(0);
});

it('records synthesized effects using the same cached samples as live playback', () => {
  const capture: TrailerAudioCapture = { timeMs: 200, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  audio.zzfx([0.5, 0, 440, 0.01, 0.05, 0.01]);
  audio.zzfx([0.5, 0, 440, 0.01, 0.05, 0.01]);
  expect(capture.events).toHaveLength(2);
  const [first, second] = capture.events;
  expect(first?.type).toBe('synth');
  if (first?.type !== 'synth' || second?.type !== 'synth') throw new Error('missing synthesized audio');
  expect(first.samples.length).toBeGreaterThan(100);
  expect(first.samples.some((sample) => sample !== 0)).toBe(true);
  expect(second.samples).toEqual(first.samples);
  expect(capture.unsupported).toEqual([]);
});

it('uses presentation time when the simulation clock has been paused', () => {
  const capture: TrailerAudioCapture = { timeMs: 1000, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture, __gm: { probes: () => ({ tick: 30 }) } });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  audio.play('clear', { pitch: 0 });
  expect(capture.events[0]?.timeMs).toBe(1000);
});

it('refuses to silently misrepresent changes to active audio settings', () => {
  const capture: TrailerAudioCapture = { timeMs: 0, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  audio.music('theme');
  audio.applySettings({ mute: true, volume: 1 });
  expect(capture.unsupported).toContain('audio settings change');
});

it('records music duck and release on the game clock', () => {
  const capture: TrailerAudioCapture = { timeMs: 0, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  audio.music('theme');
  capture.timeMs = 1000;
  const now = audio.context.currentTime;
  context.currentTime += 0.01;
  audio.buses.music.gain.setTargetAtTime(0.1, now, 0.05);
  capture.timeMs = 2000;
  audio.buses.music.gain.value = 0.45;
  expect(capture.musicGain).toBe(0.45);
  expect(capture.events.slice(1)).toEqual([
    { type: 'music-gain', timeMs: 1000, target: 0.1, timeConstant: 0.05 },
    { type: 'music-gain', timeMs: 2000, target: 0.45, timeConstant: 0 },
  ]);
  expect(capture.unsupported).toEqual([]);
});

it('records packed sampler song patterns and their stop event for trailer capture', async () => {
  const capture: TrailerAudioCapture = { timeMs: 250, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({
    rng: () => 0.5,
    win: asWindow(win),
    AudioContextCtor: contextConstructor(context),
    resolveUrl: (id) => `/assets/${id}.ogg`,
  });
  const handle = await audio.song({
    version: 1,
    bpm: 120,
    loopBars: 2,
    tracks: [
      {
        id: 'piano',
        instrument: 'sampler',
        sampler: { C4: 'piano-c4' },
        pattern: [{ t: '0:0:0', n: 'C4', d: '4n' }],
      },
    ],
  });
  capture.timeMs = 1_250;
  handle.stop();
  expect(capture.events).toEqual([
    {
      type: 'song',
      timeMs: 250,
      song: {
        version: 1,
        bpm: 120,
        loopBars: 2,
        tracks: [
          {
            id: 'piano',
            instrument: 'sampler',
            sampler: { C4: '/assets/piano-c4.ogg' },
            pattern: [{ t: '0:0:0', n: 'C4', d: '4n' }],
          },
        ],
      },
      gain: 1,
    },
    { type: 'song-stop', timeMs: 1_250 },
  ]);
  expect(capture.unsupported).toEqual([]);
});

it('exposes music low-pass and duck controls and captures their automation', () => {
  const capture: TrailerAudioCapture = { timeMs: 0, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  audio.musicBus.lowPass(1200);
  audio.musicBus.duck(0.25);
  audio.musicBus.unduck();
  expect(context.filters[0]?.frequency.targets[0]?.[0]).toBe(1200);
  expect(capture.events).toEqual([
    { type: 'music-filter', timeMs: 0, frequency: 1200, timeConstant: 0.04 },
    { type: 'music-duck', timeMs: 0, amount: 0.25, timeConstant: 0.08 },
    { type: 'music-duck', timeMs: 0, amount: 1, timeConstant: 0.25 },
  ]);
});

it('records scheduled music-bus samples and music loop points for trailer replay', () => {
  const capture: TrailerAudioCapture = { timeMs: 1000, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({
    rng: () => 0.5,
    win: asWindow(win),
    AudioContextCtor: contextConstructor(context),
    loader: {
      audio: async () => {
        throw new Error('must not decode');
      },
      resolve: (id) => ({ url: `/assets/${id}.ogg` }),
    },
  });

  audio.music('theme', { loop: [1.25, 4.5] });
  audio.play('accent', { bus: 'music', at: context.currentTime + 0.5, pitch: 0 });

  expect(capture.events).toEqual([
    { type: 'music', timeMs: 1000, id: 'theme', url: '/assets/theme.ogg', gain: 1, fade: 1.2, loop: [1.25, 4.5] },
    {
      type: 'sample',
      timeMs: 1500,
      id: 'accent',
      url: '/assets/accent.ogg',
      gain: 0.45,
      rate: 1,
      musicBus: true,
      captureId: 1,
    },
  ]);
  expect(capture.unsupported).toEqual([]);
});

it('records per-sample and global stops instead of declaring trailer audio unsupported', () => {
  const capture: TrailerAudioCapture = { timeMs: 100, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({ rng: () => 0.5, win: asWindow(win), AudioContextCtor: contextConstructor(context) });
  const handle = audio.play('short', { pitch: 0 });
  capture.timeMs = 450;
  handle?.stop();
  capture.timeMs = 800;
  audio.stop();

  expect(capture.events).toEqual([
    { type: 'sample', timeMs: 100, id: 'short', url: 'short', gain: 0.8, rate: 1, captureId: 1 },
    { type: 'sample-stop', timeMs: 450, captureId: 1 },
    { type: 'audio-stop', timeMs: 800 },
  ]);
  expect(capture.unsupported).toEqual([]);
});

it('records layered music as one group so trailer replay keeps stems together', () => {
  const capture: TrailerAudioCapture = { timeMs: 250, events: [], unsupported: [] };
  const win = Object.assign(new FakeWindow(), { __gmTrailerAudio: capture });
  const context = new FakeAudioContext();
  const audio = createAudio({
    rng: () => 0.5,
    win: asWindow(win),
    AudioContextCtor: contextConstructor(context),
    loader: {
      audio: async () => {
        throw new Error('must not decode');
      },
      resolve: (id) => ({ url: `/assets/${id}.ogg` }),
    },
  });
  audio.musicStems(
    [
      { id: 'lead', gain: 0.25 },
      { id: 'bass', gain: 0.5 },
    ],
    { vol: 0.8 },
  );

  expect(capture.events).toEqual([
    {
      type: 'music',
      timeMs: 250,
      id: 'lead',
      url: '/assets/lead.ogg',
      gain: 0.2,
      fade: 1.2,
      group: 'music-1',
    },
    {
      type: 'music',
      timeMs: 250,
      id: 'bass',
      url: '/assets/bass.ogg',
      gain: 0.4,
      fade: 1.2,
      group: 'music-1',
    },
  ]);
  expect(capture.unsupported).toEqual([]);
});
