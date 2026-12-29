import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkTrailerMusic, writeTrailerMusic, type MusicSegment } from '../src/trailer-music.js';

// Creator, 2026-12-29 (#4721): "the audio just skips every scene". The record says what the maker meant; these tests
// give the check a finished file whose sound says something else.
const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (binary) => spawnSync(binary, ['-version'], { stdio: 'ignore' }).status === 0,
);
const RATE = 16_000;
let dir = '';
const files = new Map<string, string>();
const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Plucked notes on eighths over a drum hit per beat, at 120 bpm: one bar lasts 2 s. */
function bar(seed: number): Float32Array {
  const next = random(seed);
  const out = new Float32Array(2 * RATE);
  for (let step = 0; step < 8; step++) {
    const pitch = 110 * 2 ** (Math.floor(next() * 30) / 12);
    const start = (step * RATE) / 4;
    for (let i = 0; i < RATE / 2 && start + i < out.length; i++) {
      const decay = Math.exp((-6 * i) / RATE);
      const phase = (2 * Math.PI * pitch * i) / RATE;
      out[start + i]! += 0.15 * decay * (Math.sin(phase) + 0.5 * Math.sin(2 * phase));
      if (step % 2 === 0) out[start + i]! += 0.1 * Math.exp((-60 * i) / RATE) * (2 * next() - 1);
    }
  }
  return out;
}

function chain(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const song = (bars: number[]) => chain(bars.map(bar));
const cut = (pcm: Float32Array, from: number, to: number) => pcm.slice(from * RATE, to * RATE);
function mix(bed: Float32Array, top: Float32Array, at = 0, gain = 1): Float32Array {
  const out = bed.slice();
  for (let i = 0; i < top.length && at * RATE + i < out.length; i++) out[at * RATE + i]! += gain * top[i]!;
  return out;
}
/** A hit as loud as the bed, or louder. */
function hit(seconds: number, seed: number, gain = 0.4): Float32Array {
  const next = random(seed);
  return Float32Array.from({ length: seconds * RATE }, (_, i) => gain * Math.exp((-4 * i) / RATE) * (2 * next() - 1));
}

function wav(name: string, pcm: Float32Array): string {
  const raw = join(dir, `${name}.raw`);
  const file = join(dir, `${name}.wav`);
  writeFileSync(raw, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  ffmpeg('-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', raw, '-ar', '44100', file);
  files.set(sha(file), file);
  return file;
}

function trailer(name: string, pcm: Float32Array): { video: string; seconds: number } {
  const seconds = pcm.length / RATE;
  const sound = wav(`${name}-sound`, pcm);
  const video = join(dir, `${name}.mp4`);
  const picture = `color=size=64x36:rate=10:duration=${seconds}`;
  ffmpeg('-f', 'lavfi', '-i', picture, '-i', sound, '-c:v', 'libx264', '-c:a', 'aac', '-ar', '48000', video);
  return { video, seconds };
}

function segment(file: string, end: number, extra: Partial<MusicSegment> = {}): MusicSegment {
  return { source: 'theme', sha256: sha(file), start: 0, end, sourceStart: 0, ...extra };
}

/** What the check says about a finished sound when the record claims one continuous bed. */
function verdict(name: string, pcm: Float32Array, claim: (seconds: number) => MusicSegment[]): string[] {
  const { video, seconds } = trailer(name, pcm);
  writeTrailerMusic(video, seconds, claim(seconds));
  return checkTrailerMusic(video, sha(video), seconds, (wanted) => files.get(wanted));
}

const TUNE = Array.from({ length: 30 }, (_, i) => 100 + i);
// Bars repeat exactly, as they do in a song built from loops: a wrong place scores as well as the right one.
const LOOPS = [1, 2, 1, 2, 3, 2, 1, 2, 1, 2, 4, 4, 1, 2, 1, 2, 3, 2, 1, 2];

let tune: Float32Array;
let tuneFile = '';
let loops: Float32Array;
let loopsFile = '';
beforeAll(() => {
  if (!ffmpegAvailable) return;
  dir = mkdtempSync(join(tmpdir(), 'trailer-listen-'));
  tune = song(TUNE);
  tuneFile = wav('tune', tune);
  loops = song(LOOPS);
  loopsFile = wav('loops', loops);
});
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!ffmpegAvailable)(
  'a finished trailer that passes (requires ffmpeg)',
  () => {
    it('passes a continuous bed with effects on top, from any downbeat', () => {
      let pcm = cut(tune, 4, 24);
      for (const at of [2, 5, 9, 13, 17]) pcm = mix(pcm, hit(1, at), at);
      expect(verdict('continuous', pcm, (end) => [segment(tuneFile, end, { sourceStart: 4 })])).toEqual([]);
    });

    it('passes a song whose bars repeat', () => {
      const pcm = mix(cut(loops, 0, 24), hit(1, 7), 6);
      expect(verdict('repeats', pcm, (end) => [segment(loopsFile, end)])).toEqual([]);
    });

    it('passes a rest that the song has itself', () => {
      const resting = cut(tune, 0, 30);
      resting.fill(0, 9 * RATE, 9.6 * RATE);
      const file = wav('resting', resting);
      expect(verdict('rest', cut(resting, 0, 20), (end) => [segment(file, end)])).toEqual([]);
    });

    it('skips a moment that a loud effect covers', () => {
      const pcm = mix(cut(tune, 0, 20), hit(3, 5, 3), 8);
      expect(verdict('covered', pcm, (end) => [segment(tuneFile, end)])).toEqual([]);
    });

    it('passes a loop at the recorded loop points', () => {
      const pcm = chain([cut(tune, 0, 12), cut(tune, 4, 12)]);
      expect(verdict('loop', pcm, (end) => [segment(tuneFile, end, { loop: [4, 12] })])).toEqual([]);
    });

    it('follows both songs through one planned crossfade', () => {
      const other = song(TUNE.map((seed) => seed + 900));
      const otherFile = wav('other', other);
      const first = cut(tune, 0, 9);
      const second = cut(other, 0, 12);
      for (let i = 0; i < RATE; i++) {
        first[8 * RATE + i]! *= 1 - i / RATE;
        second[i]! *= i / RATE;
      }
      const pcm = mix(mix(new Float32Array(20 * RATE), first), second, 8);
      const claim = (end: number) => [
        segment(tuneFile, 9, { bpm: 120 }),
        segment(otherFile, end, { source: 'other', start: 8, crossfade: 1, bpm: 120 }),
      ];
      expect(verdict('crossfade', pcm, claim)).toEqual([]);
    });
  },
  60_000,
);

describe.skipIf(!ffmpegAvailable)(
  'a finished trailer that fails (requires ffmpeg)',
  () => {
    it('names each time the music restarts at a cut', () => {
      const pcm = chain([cut(tune, 0, 6), cut(tune, 0, 7), cut(tune, 0, 7)]);
      const failures = verdict('restart', pcm, (end) => [segment(tuneFile, end)]);
      expect(failures).toHaveLength(2);
      expect(failures[0]).toMatch(/^music discontinuity at (5\.9|6(\.1)?)s: /);
      expect(failures[1]).toMatch(/^music discontinuity at (12\.9|13(\.1)?)s: /);
    });

    it('names a restart in a song whose bars repeat', () => {
      // the bed is in bar 5 (a bar only heard there) when it goes back to the top
      const pcm = chain([cut(loops, 0, 9), cut(loops, 0, 11)]);
      expect(verdict('repeats-restart', pcm, (end) => [segment(loopsFile, end)])[0]).toMatch(
        /^music discontinuity at (8\.9|9(\.1)?)s: /,
      );
    });

    it('names where a second song takes over', () => {
      const other = song(TUNE.map((seed) => seed + 500));
      const pcm = chain([cut(tune, 0, 10), cut(other, 0, 10)]);
      const failures = verdict('second-song', pcm, (end) => [segment(tuneFile, end)]);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatch(/^music discontinuity at (9\.[89]|10(\.[12])?)s: .*not heard/);
    });

    it('names a silence in the middle', () => {
      const pcm = cut(tune, 0, 20);
      pcm.fill(0, 11 * RATE, 11.6 * RATE);
      const failures = verdict('silence', pcm, (end) => [segment(tuneFile, end)]);
      expect(failures).toEqual([
        expect.stringMatching(/^music discontinuity at 1(0\.9|1(\.1)?)s: the sound drops out/),
      ]);
    });

    it('hears the music of the clips under the bed', () => {
      // each scene brings the song from its own start
      const scenes = chain([cut(tune, 0, 5), cut(tune, 0, 5), cut(tune, 0, 5), cut(tune, 0, 5)]);
      const pcm = mix(cut(tune, 30, 50), scenes, 0, 0.7);
      const failures = verdict('clip-music', pcm, (end) => [segment(tuneFile, end, { sourceStart: 30 })]);
      // one failure per scene, each at the scene's own start
      expect(failures.map((failure) => /at ([\d.]+)s: .*second time/.exec(failure)?.[1])).toEqual([
        '0',
        '5',
        '10',
        '15',
      ]);
    });
  },
  60_000,
);

describe.skipIf(!ffmpegAvailable)(
  'what cannot be judged, and how long it takes (requires ffmpeg)',
  () => {
    it('refuses a soundtrack copied whole as the song', () => {
      const { video, seconds } = trailer('copied', chain([cut(tune, 0, 8), cut(tune, 0, 8)]));
      const sound = join(dir, 'copied-soundtrack.m4a');
      ffmpeg('-i', video, '-vn', '-c:a', 'copy', sound);
      files.set(sha(sound), sound);
      const check = () => checkTrailerMusic(video, sha(video), seconds, (wanted) => files.get(wanted));
      writeTrailerMusic(video, seconds, [segment(sound, seconds)]);
      expect(check()).toEqual([expect.stringMatching(/^music discontinuity at 0s: .*soundtrack/)]);
      files.set(sha(video), video);
      writeTrailerMusic(video, seconds, [segment(video, seconds)]);
      expect(check()).toEqual([expect.stringMatching(/^music discontinuity at 0s: .*picture/)]);
      // the record of the trailer that shipped: a sentence, and no song
      writeFileSync(
        join(dir, 'copied.music.json'),
        JSON.stringify({
          version: 1,
          sha256: sha(video),
          segments: [
            { source: "the approved trailer's own sound track, copied whole", start: 0, end: 16, sourceStart: 0 },
          ],
        }),
      );
      expect(check()).toEqual([expect.stringContaining('names no song file')]);
    });

    it('fails when it cannot judge: a missing song, or too little of it heard', () => {
      const missing = { ...segment(tuneFile, 20), sha256: 'a'.repeat(64) };
      expect(verdict('missing', cut(tune, 0, 20), () => [missing])).toEqual([
        expect.stringMatching(/song theme \(sha256 aaaaaaaaaaaa…\) was not found/),
      ]);
      const next = random(9);
      const noise = Float32Array.from({ length: 20 * RATE }, () => next() - 0.5);
      expect(verdict('drowned', mix(cut(tune, 0, 20), noise, 0, 3), (end) => [segment(tuneFile, end)])).toEqual([
        expect.stringMatching(/^only \d+% of the video could be matched/),
      ]);
    });

    it('judges a minute of video against a long song in under 20 s', () => {
      const long = song(Array.from({ length: 120 }, (_, i) => 2000 + i));
      const longFile = wav('long', long);
      const other = song(Array.from({ length: 30 }, (_, i) => 4000 + i));
      const started = performance.now();
      const failures = verdict('minute', mix(cut(other, 0, 60), cut(long, 0, 10)), (end) => [segment(longFile, end)]);
      expect(failures).not.toEqual([]);
      expect(performance.now() - started).toBeLessThan(20_000);
    });
  },
  60_000,
);
