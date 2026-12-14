import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { soundLogCues } from '../src/trailer-log.js';

it('renders captured sampler patterns and honors stop events', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-song-'));
  try {
    writeFileSync(join(root, 'piano.ogg'), 'piano');
    const cues = soundLogCues(
      {
        events: [
          {
            type: 'song',
            timeMs: 500,
            song: {
              bpm: 120,
              loopBars: 2,
              tracks: [
                {
                  instrument: 'sampler',
                  sampler: { C4: '/piano.ogg' },
                  pattern: [
                    { t: '0:0:0', n: 'D4', d: '1n', v: 0.5 },
                    { t: '1:0:0', n: 'D4', d: '1n', v: 0.5 },
                  ],
                },
              ],
            },
            gain: 0.8,
          },
          { type: 'song-stop', timeMs: 3_000 },
        ],
        unsupported: [],
      },
      root,
      'http://127.0.0.1:1234/',
      5,
      root,
    );
    expect(cues).toEqual([
      {
        file: join(root, 'piano.ogg'),
        time: 0.5,
        gain: 0.4,
        rate: 2 ** (2 / 12),
        length: 2,
      },
      {
        file: join(root, 'piano.ogg'),
        time: 2.5,
        gain: 0.4,
        rate: 2 ** (2 / 12),
        length: 0.5,
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('rejects sampler patterns that would exceed the bounded trailer filter graph', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-song-limit-'));
  try {
    writeFileSync(join(root, 'piano.ogg'), 'piano');
    expect(() =>
      soundLogCues(
        {
          events: [
            {
              type: 'song',
              timeMs: 0,
              song: {
                bpm: 120,
                loopBars: 1,
                tracks: [
                  {
                    instrument: 'sampler',
                    sampler: { C4: '/piano.ogg' },
                    pattern: Array.from({ length: 513 }, () => ({ t: '0:0:0', n: 'C4', d: '4n' })),
                  },
                ],
              },
              gain: 1,
            },
          ],
          unsupported: [],
        },
        root,
        'http://127.0.0.1:1234/',
        5,
      ),
    ).toThrow('captured song exceeds 512 trailer notes');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('matches recorded sounds to local build files and stops music on a change', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-log-'));
  try {
    writeFileSync(join(root, 'music.ogg'), 'music');
    writeFileSync(join(root, 'clear.wav'), 'clear');
    const cues = soundLogCues(
      {
        unsupported: [],
        events: [
          { type: 'music', timeMs: 0, id: 'theme', url: '/music.ogg', gain: 0.3, fade: 1 },
          { type: 'sample', timeMs: 1200, id: 'clear', url: '/clear.wav', gain: 0.6, rate: 0.9 },
          { type: 'music-stop', timeMs: 2000, fade: 0.5 },
        ],
      },
      root,
      'http://127.0.0.1:1234/',
      5,
    );
    expect(cues).toEqual([
      { file: join(root, 'music.ogg'), time: 0, gain: 0.3, loop: true, length: 3, fadeIn: 1, fadeOut: 1 },
      { file: join(root, 'clear.wav'), time: 1.2, gain: 0.6, rate: 0.9 },
    ]);
    expect(() => soundLogCues({ unsupported: ['zzfx'], events: [] }, root, 'http://127.0.0.1:1234/', 5)).toThrow(
      'zzfx',
    );
    expect(() =>
      soundLogCues(
        {
          unsupported: [],
          events: [{ type: 'sample', timeMs: 0, id: 'x', url: 'https://other.test/x', gain: 1, rate: 1 }],
        },
        root,
        'http://127.0.0.1:1234/',
        5,
      ),
    ).toThrow('not on the game origin');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('writes captured synthesized samples as a playable WAV cue', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-synth-'));
  try {
    const cues = soundLogCues(
      { unsupported: [], events: [{ type: 'synth', timeMs: 500, samples: [0, 0.5, -0.5], gain: 0.8 }] },
      root,
      'http://127.0.0.1:1234/',
      1,
      root,
    );
    expect(cues).toEqual([{ file: join(root, 'synth-0.wav'), time: 0.5, gain: 0.8 }]);
    expect(readFileSync(cues[0]!.file).subarray(0, 4).toString()).toBe('RIFF');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('applies music bus automation across overlapping tracks', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-music-gain-'));
  try {
    writeFileSync(join(root, 'music.ogg'), 'music');
    const cues = soundLogCues(
      {
        musicGain: 0.45,
        unsupported: [],
        events: [
          { type: 'music', timeMs: 0, id: 'a', url: '/music.ogg', gain: 1, fade: 0 },
          { type: 'music-gain', timeMs: 1000, target: 0.1, timeConstant: 0.05 },
          { type: 'music-duck', timeMs: 1000, amount: 0.25, timeConstant: 0.08 },
          { type: 'music', timeMs: 2000, id: 'b', url: '/music.ogg', gain: 1, fade: 1 },
          { type: 'music-gain', timeMs: 2500, target: 0.45, timeConstant: 0.1 },
          { type: 'music-duck', timeMs: 2500, amount: 1, timeConstant: 0.25 },
        ],
      },
      root,
      'http://127.0.0.1:1234/',
      5,
    );
    expect(cues).toHaveLength(2);
    for (const cue of cues)
      expect(cue.busGain).toEqual({
        initial: 0.45,
        targets: [
          { time: 1, target: 0.1, timeConstant: 0.05 },
          { time: 2.5, target: 0.45, timeConstant: 0.1 },
        ],
      });
    for (const cue of cues)
      expect(cue.duckGain).toEqual({
        initial: 1,
        targets: [
          { time: 1, target: 0.25, timeConstant: 0.08 },
          { time: 2.5, target: 1, timeConstant: 0.25 },
        ],
      });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('replays captured loop points and sorts scheduled sample requests by presentation time', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-scheduled-audio-'));
  try {
    writeFileSync(join(root, 'music.ogg'), 'music');
    writeFileSync(join(root, 'accent.ogg'), 'accent');
    const cues = soundLogCues(
      {
        musicGain: 0.45,
        unsupported: [],
        events: [
          { type: 'sample', timeMs: 1500, id: 'accent', url: '/accent.ogg', gain: 0.45, rate: 1, musicBus: true },
          { type: 'music', timeMs: 1000, id: 'theme', url: '/music.ogg', gain: 1, fade: 0, loop: [1.25, 4.5] },
        ],
      },
      root,
      'http://127.0.0.1:1234/',
      5,
    );
    expect(cues).toEqual([
      {
        file: join(root, 'music.ogg'),
        time: 1,
        gain: 1,
        loop: true,
        length: 4,
        fadeIn: 0,
        loopPoints: [1.25, 4.5],
        busGain: { initial: 0.45, targets: [] },
        duckGain: { initial: 1, targets: [] },
      },
      {
        file: join(root, 'accent.ogg'),
        time: 1.5,
        gain: 0.45,
        rate: 1,
        busGain: { initial: 0.45, targets: [] },
        duckGain: { initial: 1, targets: [] },
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('cuts captured samples and music at SDK stop times', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-stop-audio-'));
  try {
    writeFileSync(join(root, 'sample.wav'), 'sample');
    writeFileSync(join(root, 'music.ogg'), 'music');
    const cues = soundLogCues(
      {
        unsupported: [],
        events: [
          { type: 'sample', timeMs: 0, id: 'one', url: '/sample.wav', gain: 1, rate: 1, captureId: 7 },
          { type: 'music', timeMs: 0, id: 'theme', url: '/music.ogg', gain: 1, fade: 0 },
          { type: 'sample-stop', timeMs: 500, captureId: 7 },
          { type: 'audio-stop', timeMs: 750 },
        ],
      },
      root,
      'http://127.0.0.1:1234/',
      2,
    );
    expect(cues).toEqual([
      { file: join(root, 'sample.wav'), time: 0, gain: 1, rate: 1, length: 0.5 },
      { file: join(root, 'music.ogg'), time: 0, gain: 1, loop: true, length: 0.75, fadeIn: 0 },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps music stems in the same captured group until the next music change', () => {
  const root = mkdtempSync(join(tmpdir(), 'trailer-music-stems-'));
  try {
    for (const name of ['lead', 'bass', 'next']) writeFileSync(join(root, `${name}.ogg`), name);
    const cues = soundLogCues(
      {
        unsupported: [],
        events: [
          { type: 'music', timeMs: 0, id: 'lead', url: '/lead.ogg', gain: 0.2, fade: 0.5, group: 'stems-1' },
          { type: 'music', timeMs: 0, id: 'bass', url: '/bass.ogg', gain: 0.4, fade: 0.5, group: 'stems-1' },
          { type: 'music', timeMs: 1000, id: 'next', url: '/next.ogg', gain: 1, fade: 0 },
        ],
      },
      root,
      'http://127.0.0.1:1234/',
      3,
    );
    expect(cues).toEqual([
      { file: join(root, 'lead.ogg'), time: 0, gain: 0.2, loop: true, length: 1, fadeIn: 0.5, fadeOut: 0 },
      { file: join(root, 'bass.ogg'), time: 0, gain: 0.4, loop: true, length: 1, fadeIn: 0.5, fadeOut: 0 },
      { file: join(root, 'next.ogg'), time: 1, gain: 1, loop: true, length: 2, fadeIn: 0 },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
