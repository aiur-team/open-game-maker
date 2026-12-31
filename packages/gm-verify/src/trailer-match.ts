/** Find a short piece of sound inside a song: normalised cross-correlation through an overlapped FFT. */

const SIZE = 2 ** 16;

/** Radix-2 FFT in place; the inverse is unscaled. */
class Fft {
  private readonly cos = new Float64Array(SIZE / 2);
  private readonly sin = new Float64Array(SIZE / 2);
  private readonly swap = new Uint32Array(SIZE);

  constructor() {
    for (let i = 0; i < SIZE / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / SIZE);
      this.sin[i] = Math.sin((2 * Math.PI * i) / SIZE);
    }
    for (let i = 1; i < SIZE; i++) this.swap[i] = (this.swap[i >> 1]! >> 1) | (i & 1 ? SIZE / 2 : 0);
  }

  run(re: Float64Array, im: Float64Array, inverse = false): void {
    const { cos, sin, swap } = this;
    for (let i = 0; i < SIZE; i++) {
      const j = swap[i]!;
      if (j <= i) continue;
      const real = re[i]!;
      const imaginary = im[i]!;
      re[i] = re[j]!;
      im[i] = im[j]!;
      re[j] = real;
      im[j] = imaginary;
    }
    const sign = inverse ? 1 : -1;
    for (let half = 1; half < SIZE; half *= 2) {
      const step = SIZE / 2 / half;
      for (let start = 0; start < SIZE; start += 2 * half)
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = start + k;
          const b = a + half;
          const wr = cos[w]!;
          const wi = sign * sin[w]!;
          const xr = re[b]! * wr - im[b]! * wi;
          const xi = re[b]! * wi + im[b]! * wr;
          re[b] = re[a]! - xr;
          im[b] = im[a]! - xi;
          re[a]! += xr;
          im[a]! += xi;
        }
    }
  }
}

export type Match = { at: number; score: number };

/** Normalised correlation of `length` samples of `sound` from `from` with `song` from `at`, and the song's gain there. */
export function compare(sound: Float32Array, from: number, length: number, song: Float32Array, at: number) {
  let dot = 0;
  let soundEnergy = 0;
  let songEnergy = 0;
  for (let i = 0; i < length; i++) {
    const a = sound[from + i] ?? 0;
    const b = song[at + i] ?? 0;
    dot += a * b;
    soundEnergy += a * a;
    songEnergy += b * b;
  }
  if (soundEnergy < 1e-9 || songEnergy < 1e-9) return { score: 0, gain: 0 };
  return { score: dot / Math.sqrt(soundEnergy * songEnergy), gain: dot / songEnergy };
}

/** A song prepared once, so that many pieces can be looked up in it. */
export class SongIndex {
  private readonly fft = new Fft();
  /** Two neighbouring blocks of the song share one complex transform: the real and the imaginary part. */
  private readonly blocks: { re: Float64Array; im: Float64Array }[] = [];
  private readonly energy: Float64Array;
  private readonly step: number;

  constructor(
    readonly song: Float32Array,
    private readonly length: number,
  ) {
    this.step = SIZE - length + 1;
    this.energy = new Float64Array(song.length + 1);
    for (let i = 0; i < song.length; i++) this.energy[i + 1] = this.energy[i]! + song[i]! ** 2;
    for (let start = 0; start + length <= song.length; start += 2 * this.step) {
      const re = new Float64Array(SIZE);
      const im = new Float64Array(SIZE);
      re.set(song.subarray(start, start + SIZE));
      im.set(song.subarray(start + this.step, start + this.step + SIZE));
      this.fft.run(re, im);
      this.blocks.push({ re, im });
    }
  }

  /** The best match within `reach` samples of a position. */
  near(sound: Float32Array, from: number, at: number, reach: number): Match & { gain: number } {
    const { song, length, energy } = this;
    let best = { at, score: 0, gain: 0 };
    let soundEnergy = 0;
    for (let i = from; i < from + length; i++) soundEnergy += sound[i]! ** 2;
    if (soundEnergy < 1e-9) return best;
    const last = Math.min(at + reach, song.length - length);
    for (let start = Math.max(0, at - reach); start <= last; start++) {
      const songEnergy = energy[start + length]! - energy[start]!;
      if (songEnergy < 1e-9) continue;
      let dot = 0;
      for (let i = 0; i < length; i++) dot += sound[from + i]! * song[start + i]!;
      const score = dot / Math.sqrt(soundEnergy * songEnergy);
      if (score > best.score) best = { at: start, score, gain: dot / songEnergy };
    }
    return best;
  }

  /** The places in the song that sound like the piece, best first: every one within 0.05 of the best. */
  search(piece: Float32Array): Match[] {
    const wr = new Float64Array(SIZE);
    const wi = new Float64Array(SIZE);
    wr.set(piece);
    this.fft.run(wr, wi);
    const norm = Math.sqrt(piece.reduce((sum, value) => sum + value * value, 0));
    if (norm < 1e-6) return [];
    const quiet = (1e-4 * this.energy.at(-1)! * this.length) / this.song.length;
    // one best place per tenth of the piece keeps repeats apart without listing every neighbour of a peak
    const span = Math.ceil(this.length / 10);
    const best: Match[] = [];
    const take = (values: Float64Array, start: number) => {
      const last = Math.min(this.step, this.song.length - this.length - start + 1);
      for (let i = 0; i < last; i++) {
        const at = start + i;
        const energy = this.energy[at + this.length]! - this.energy[at]!;
        if (energy <= quiet) continue;
        const score = values[i]! / SIZE / (norm * Math.sqrt(energy));
        const slot = Math.floor(at / span);
        if (score > (best[slot]?.score ?? 0)) best[slot] = { at, score };
      }
    };
    const re = new Float64Array(SIZE);
    const im = new Float64Array(SIZE);
    for (const [index, block] of this.blocks.entries()) {
      for (let i = 0; i < SIZE; i++) {
        re[i] = block.re[i]! * wr[i]! + block.im[i]! * wi[i]!;
        im[i] = block.im[i]! * wr[i]! - block.re[i]! * wi[i]!;
      }
      this.fft.run(re, im, true);
      take(re, 2 * index * this.step);
      take(im, (2 * index + 1) * this.step);
    }
    const found = best.filter(Boolean).sort((a, b) => b.score - a.score);
    return found.filter((match) => match.score >= found[0]!.score - 0.05).slice(0, 20);
  }
}
