import { execFileSync } from 'node:child_process';

import { compare, SongIndex } from './trailer-match.js';
import type { MusicSegment } from './trailer-music.js';

const RATE = 8000;
const WINDOW = 2 * RATE;
const HOP = RATE / 2;
/** A tenth of a second: the grain of a reported time. */
const FRAME = RATE / 10;
/** Codecs shift the sound by a few milliseconds; a jump is longer. */
const DRIFT = 0.05 * RATE;
/** Real trailers score 0.55–0.98 at the right place with effects on top. */
const HEARD = 0.5;
const CLEARLY_BETTER = 0.2;
/** Under this share of its usual gain the song is not playing below an effect: it is gone. Ducking keeps half. */
const GONE = 0.15;
const ENOUGH = 0.5;

type Bed = MusicSegment & { file: string };
const seconds = (samples: number) => `${Math.round((samples / RATE) * 10) / 10}s`;
const problem = (samples: number, what: string) => `music discontinuity at ${seconds(samples)}: ${what}`;

function decode(file: string, rate = 1): Float32Array {
  const filters = rate === 1 ? [] : ['-af', `aresample=48000,asetrate=${Math.round(48_000 * rate)}`];
  const bytes = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-map', '0:a:0', ...filters, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'],
    { maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 4)));
}

/** The song as the mixer plays it from its first sample, repeated at its own loop points for as long as the bed runs. */
function played(bed: Bed): Float32Array {
  const song = decode(bed.file, bed.rate);
  if (!bed.loop) return song;
  const [start, end] = bed.loop.map((time) => Math.round((time / (bed.rate ?? 1)) * RATE)) as [number, number];
  const need = Math.ceil((bed.sourceStart / (bed.rate ?? 1) + bed.end - bed.start) * RATE);
  if (end <= start || end > song.length || need <= end) return song;
  const out = new Float32Array(need);
  out.set(song.subarray(0, end));
  for (let at = end; at < need; at += end - start) out.set(song.subarray(start, Math.min(end, start + need - at)), at);
  return out;
}

/** The level of each tenth of a second. */
function levels(sound: Float32Array): number[] {
  return Array.from({ length: Math.floor(sound.length / FRAME) }, (_, frame) => {
    let energy = 0;
    for (let i = frame * FRAME; i < (frame + 1) * FRAME; i++) energy += sound[i]! ** 2;
    return Math.sqrt(energy / FRAME);
  });
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Where the sound falls to nothing for 0.4 s or more. A short rest that the song has itself is no gap. */
function dropouts(sound: Float32Array, rests: (at: number) => boolean): string[] {
  const loud = levels(sound);
  const floor = Math.max(1e-4, 0.02 * median(loud));
  const failures: string[] = [];
  let from = 0;
  for (let frame = 0; frame <= loud.length; frame++) {
    if (frame < loud.length && loud[frame]! < floor) continue;
    const gap = Array.from({ length: frame - from }, (_, i) => (from + i) * FRAME);
    if (gap.length >= 10 || (gap.length >= 4 && !gap.every(rests)))
      failures.push(problem(from * FRAME, `the sound drops out until ${seconds(frame * FRAME)}; the song never stops`));
    from = frame + 1;
  }
  return failures;
}

/** Remove the bed a tenth of a second at a time, which also follows ducking, and keep what plays on top of it. */
function withoutBed(sound: Float32Array, from: number, length: number, song: Float32Array, at: number) {
  const rest = new Float32Array(length);
  let restEnergy = 0;
  let energy = 0;
  for (let start = 0; start < length; start += FRAME) {
    const size = Math.min(FRAME, length - start);
    const { gain } = compare(sound, from + start, size, song, at + start);
    for (let i = start; i < start + size; i++) {
      rest[i] = (sound[from + i] ?? 0) - gain * (song[at + i] ?? 0);
      restEnergy += rest[i]! ** 2;
      energy += (sound[from + i] ?? 0) ** 2;
    }
  }
  return { rest, share: energy ? Math.sqrt(restEnergy / energy) : 0 };
}

type Unheard = { from: number; gain: number; shift: number };

/** Follow one song through its part of the video. */
class BedListener {
  readonly failures: string[] = [];
  private readonly song: Float32Array;
  private readonly index: SongIndex;
  private readonly length: number;
  private readonly heard: boolean[] = [];
  private readonly gains: number[] = [];
  private readonly unheard: Unheard[] = [];
  /** The song position minus the video position; one constant value is one continuous bed. */
  private shift: number;
  private lastHeard: number;
  private readonly quiet: boolean[];
  private readonly planned: number;
  private copies = 0;

  constructor(
    private readonly sound: Float32Array,
    private readonly bed: Bed,
    private readonly from: number,
    private readonly to: number,
  ) {
    this.song = played(bed);
    this.length = Math.min(WINDOW, to - from);
    this.index = new SongIndex(this.song, this.length);
    this.shift = Math.round((bed.sourceStart / (bed.rate ?? 1) - bed.start) * RATE);
    this.lastHeard = from;
    this.planned = this.shift;
    const loud = levels(this.song);
    const floor = 0.05 * median(loud);
    this.quiet = loud.map((level) => level < floor);
  }

  /** Whether the song itself is silent where the record puts it at this moment. */
  rests(at: number): boolean {
    return this.quiet[Math.round((at + this.planned) / FRAME)] ?? false;
  }

  /** The best match within a codec's drift of a position. */
  private near(from: number, at: number) {
    const close = this.index.near(this.sound, from, at, 8);
    return close.score >= HEARD ? close : this.index.near(this.sound, from, at, DRIFT);
  }

  /** Repeated bars score alike, so the place that also fits the next seconds is the real one. */
  private elsewhere(from: number) {
    const places = this.index.search(this.sound.slice(from, from + this.length));
    // the window can begin before the jump, so only its second half and what follows decide
    const skip = this.length >> 1;
    const length = Math.min(3 * WINDOW, this.to - from) - skip;
    const fits = places.map((place) => ({
      ...place,
      long: compare(this.sound, from + skip, length, this.song, place.at + skip),
    }));
    return fits.sort((a, b) => b.long.score - a.long.score)[0];
  }

  /** The tenth of a second where the sound stops fitting one position and starts fitting the next, if there is one. */
  private change(from: number, to: number, before: number, after?: number): number {
    const frames = Math.floor((Math.min(to, this.to) - from) / FRAME);
    let best = { frame: 0, total: 0 };
    let total = 0;
    for (let frame = 0; frame < frames; frame++) {
      const at = from + frame * FRAME;
      const fit = (shift: number) => compare(this.sound, at, FRAME, this.song, at + shift).score;
      total += fit(before) - (after === undefined ? 0.3 : fit(after));
      if (total > best.total) best = { frame: frame + 1, total };
    }
    return from + best.frame * FRAME;
  }

  private songTime(at: number): string {
    const rate = this.bed.rate ?? 1;
    let time = (Math.max(0, at) / RATE) * rate;
    const [start, end] = this.bed.loop ?? [0, Infinity];
    if (time >= end) time = start + ((time - start) % (end - start));
    return `${Math.round(time * 10) / 10}s`;
  }

  private mark(from: number, length = this.length): void {
    for (let frame = Math.floor(from / FRAME); frame < (from + length) / FRAME; frame++) this.heard[frame] = true;
  }

  /** An effect rarely covers a whole window: the song is still heard between the hits. */
  private markBetweenHits(from: number, at: number): void {
    for (let start = 0; start + HOP <= this.length; start += HOP)
      if (compare(this.sound, from + start, HOP, this.song, at + start).score >= HEARD) this.mark(from + start, HOP);
  }

  private window(from: number, step: number): void {
    const here = this.near(from, from + this.shift);
    if (here.score >= HEARD) {
      this.shift = here.at - from;
      this.gains.push(here.gain);
      this.lastHeard = from;
      this.mark(from);
      if (step % 2 === 0) this.listenForCopy(from);
      return;
    }
    // a search reads the whole song, so a long unheard stretch is searched every two seconds; `change` finds the time
    const waited = (from - this.lastHeard) / HOP;
    const other = waited > 4 && waited % 4 ? undefined : this.elsewhere(from);
    if (!other || other.score < HEARD || other.score < here.score + CLEARLY_BETTER) {
      this.unheard.push({ from, gain: here.gain, shift: this.shift });
      this.markBetweenHits(from, here.at);
      return;
    }
    const after = other.at - from;
    const at = this.change(this.lastHeard, from + this.length, this.shift, after);
    this.failures.push(
      problem(at, `${this.bed.source} jumps from ${this.songTime(at + this.shift)} to ${this.songTime(at + after)}`),
    );
    this.shift = after;
    this.lastHeard = from;
    this.mark(from);
  }

  /** A clip recorded with the game's music brings the song a second time, under the bed. */
  private listenForCopy(from: number): void {
    const { rest, share } = withoutBed(this.sound, from, this.length, this.song, from + this.shift);
    const copy =
      share < 0.25
        ? undefined
        : this.index.search(rest).find((place) => Math.abs(place.at - from - this.shift) > DRIFT);
    this.copies = copy && copy.score >= 0.6 ? this.copies + 1 : 0;
    // one window can be a sting cut from the song; two in a row are music
    if (this.copies === 2)
      this.failures.push(
        problem(
          Math.max(this.from, from - 2 * HOP),
          `${this.bed.source} plays a second time under the bed; a clip or an effect still carries the game's music`,
        ),
      );
  }

  run(): number {
    if (this.length < RATE / 2) return 0;
    const starts: number[] = [];
    for (let from = this.from; from + this.length <= this.to; from += HOP) starts.push(from);
    const last = this.to - this.length;
    if (starts.at(-1) !== last) starts.push(last);
    for (const [step, from] of starts.entries()) this.window(from, step);
    this.findGone();
    return this.heard.filter(Boolean).length * FRAME;
  }

  /** An effect lies over the bed, so the song's own share of the sound stays; when that goes too, the song is gone. */
  private findGone(): void {
    const usual = median(this.gains);
    if (!usual) return;
    let run: Unheard[] = [];
    for (const window of [...this.unheard, undefined]) {
      if (window && window.gain < GONE * usual && (!run.length || window.from - run.at(-1)!.from <= HOP)) {
        run.push(window);
        continue;
      }
      if (run.length > 1) {
        const from = run[0]!.from;
        const at = this.change(Math.max(this.from, from - WINDOW), from + this.length, run[0]!.shift);
        const end = seconds(run.at(-1)!.from + this.length);
        this.failures.push(
          problem(at, `${this.bed.source} is not heard until ${end}; another song or sound plays in its place`),
        );
      }
      run = window && window.gain < GONE * usual ? [window] : [];
    }
  }
}

/**
 * Listen to the finished file: decode the video and the named songs, find where in its song each moment comes from,
 * and return every reason the bed is not one continuous song. Moments an effect covers are skipped.
 */
export function listenToTrailer(video: string, duration: number, beds: Bed[]): string[] {
  const sound = new Float32Array(Math.round(duration * RATE));
  sound.set(decode(video).subarray(0, sound.length));
  const listeners = beds.map((bed, i) => {
    // while two songs cross, neither is alone enough to follow
    const from = Math.round((bed.start + (bed.crossfade ?? 0)) * RATE);
    const to = Math.min(sound.length, Math.round((beds[i + 1]?.start ?? duration) * RATE));
    return new BedListener(sound, bed, from, to);
  });
  const heard = listeners.reduce((sum, listener) => sum + listener.run(), 0);
  const failures = [
    ...dropouts(sound, (at) => listeners.some((listener) => listener.rests(at))),
    ...listeners.flatMap((listener) => listener.failures),
  ];
  const share = Math.min(1, heard / sound.length);
  if (!failures.length && share < ENOUGH)
    failures.push(
      `only ${Math.floor(share * 100)}% of the video could be matched to the named song, too little to judge; ` +
        'another song plays, or effects cover it',
    );
  return failures;
}
