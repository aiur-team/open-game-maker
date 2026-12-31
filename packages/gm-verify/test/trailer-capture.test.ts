import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { ffmpeg, hasFfmpeg, phoneH264Args } from '../src/capture.js';
import { checkTrailer, TRAILER_RECORD } from '../src/trailer-check.js';
import { sha256Of } from '../src/trailer-music.js';
import { captureTrailer, trailerScriptSchema } from '../src/trailer.js';

const game = vi.hoisted(() => ({ leaks: false }));
vi.mock('../src/browser.js', () => ({
  launch: async () => ({ close: async () => {} }),
  openGame: async (_browser: unknown, url: string) => {
    const second = url.includes('scenario=second');
    return {
      hooks: {},
      game: {
        evaluate: async () => ({
          sdk: true,
          events: [
            { type: 'sample', timeMs: 0, id: 'sting', url: '/hit.wav', gain: 1, rate: 1, musicBus: true },
            { type: 'sample', timeMs: 0, id: 'score', url: '/score.wav', gain: 1, rate: 1, musicBus: true },
            { type: 'sample', timeMs: second ? 0 : 7500, id: 'hit', url: '/hit.wav', rate: 1, gain: 4 },
            ...(game.leaks ? [{ type: 'sample', timeMs: 7600, id: 'score', url: '/score.wav', rate: 1, gain: 1 }] : []),
          ],
          unsupported: [],
        }),
      },
      close: async () => {},
    };
  },
}));
vi.mock('../src/server.js', () => ({
  serveStatic: async () => ({ url: 'http://127.0.0.1:1234/', close: async () => {} }),
}));
vi.mock('../src/semaphore.js', () => ({ acquireSlot: async () => ({ release() {} }) }));
vi.mock('../src/trailer-video.js', () => ({
  recordTrailerVideo: async (_hooks: unknown, { fps, seconds }: { fps: number; seconds: number }, output: string) => {
    const color = output.endsWith('0.mp4') ? 'red' : 'blue';
    ffmpeg('ffmpeg', [
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:size=1280x720:rate=${fps}`,
      ...phoneH264Args(fps),
      '-frames:v',
      String(Math.round(seconds * fps)),
      '-threads',
      '2',
      output,
    ]);
  },
}));

function tone(pcm: Buffer, start: number, frequency: number): number {
  let sin = 0;
  let cos = 0;
  const first = Math.round(start * 48_000);
  for (let i = first; i < first + 4_800; i++) {
    const phase = (i * 2 * Math.PI * frequency) / 48_000;
    const sample = pcm.readFloatLE(i * 4);
    sin += sample * Math.sin(phase);
    cos += sample * Math.cos(phase);
  }
  return Math.hypot(sin, cos);
}

it.skipIf(!hasFfmpeg() || !hasFfmpeg('ffprobe'))(
  'keeps the soundtrack playhead and ducking across a snapped scene cut (requires ffmpeg and ffprobe)',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trailer-continuous-'));
    const menus = { selectors: [], routes: [] };
    try {
      // At 6 s the score changes pitch. A restart at the cut would take it back to 440 Hz.
      ffmpeg('ffmpeg', [
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=660:duration=12',
        '-filter_complex',
        '[0:a][1:a]concat=n=2:v=0:a=1',
        join(dir, 'score.wav'),
      ]);
      ffmpeg('ffmpeg', ['-f', 'lavfi', '-i', 'sine=frequency=997:duration=0.5', join(dir, 'hit.wav')]);
      const [video] = await captureTrailer({
        serveDir: dir,
        outDir: dir,
        script: trailerScriptSchema.parse([{ seconds: 8 }, { scenario: 'second', seconds: 8 }]),
        software: true,
        fps: 6,
        bpm: 100,
      });
      expect(checkTrailer(dir, menus, () => join(dir, 'score.wav'))).toEqual([]);
      const record = JSON.parse(readFileSync(join(dir, TRAILER_RECORD), 'utf8')) as { scenes: { frames: number }[] };
      const { segments } = JSON.parse(readFileSync(join(dir, 'trailer-landscape.music.json'), 'utf8')) as {
        segments: unknown[];
      };
      expect(segments).toEqual([
        { source: 'score', sha256: sha256Of(join(dir, 'score.wav')), start: 0, end: 16, sourceStart: 0, bpm: 100 },
      ]);
      expect(record.scenes.map((scene) => scene.frames)).toEqual([47, 49]);
      const pcm = execFileSync(
        'ffmpeg',
        ['-v', 'error', '-i', video!, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const bed = tone(pcm, 6.5, 660);
      for (const time of [7.65, 7.9]) {
        expect(tone(pcm, time, 660) / bed).toBeGreaterThan(0.45);
        expect(tone(pcm, time, 660) / bed).toBeLessThan(0.65);
        expect(tone(pcm, time, 997)).toBeGreaterThan(bed);
      }
      expect(tone(pcm, 9, 440)).toBeLessThan(bed * 0.05);
      expect(tone(pcm, 9, 660)).toBeGreaterThan(bed * 0.9);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

it.skipIf(!hasFfmpeg() || !hasFfmpeg('ffprobe'))(
  'stops when a scene plays the soundtrack as an effect (requires ffmpeg and ffprobe)',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trailer-leak-'));
    game.leaks = true;
    try {
      for (const [name, seconds] of [
        ['score', 18],
        ['hit', 0.5],
      ])
        ffmpeg('ffmpeg', ['-f', 'lavfi', '-i', `sine=duration=${seconds}`, join(dir, `${name}.wav`)]);
      const script = trailerScriptSchema.parse([{ seconds: 8 }, { scenario: 'second', seconds: 8 }]);
      await expect(captureTrailer({ serveDir: dir, outDir: dir, script, software: true, fps: 6 })).rejects.toThrow(
        'plays its soundtrack score as an effect',
      );
    } finally {
      game.leaks = false;
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
