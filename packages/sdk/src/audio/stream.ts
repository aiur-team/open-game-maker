import { indexMp3, type Mp3Index } from './mp3.js';

export { skipId3 as id3Length } from './mp3.js';

/*
 * A long track, decoded a piece at a time ahead of the playhead. Decoded whole, a 340 s track takes 130 MB, up to four
 * times over on iPhone, where the app plays the game's sound from its own copy, and nothing is heard until all of it is
 * done. An MP3 can be cut at any frame: a piece is decoded with a few frames before it, since a frame needs its
 * predecessors, and only the piece itself is kept.
 */

/** Shorter music is decoded whole: it is small, and its loop is one native source. */
const MIN_SECONDS = 30;
const FIRST_SECONDS = 4;
const PIECE_SECONDS = 12;
/** Decode the next piece while at least this much is still to be heard. */
const AHEAD_SECONDS = 12;
const TICK_MS = 500;
/** The longest wait before a failed piece is tried again. */
const MAX_RETRY_MS = 8000;
/** Frames decoded before a piece (bit reservoir, overlap and filter all settle) and after it. */
const LEAD_FRAMES = 12;
const TAIL_FRAMES = 2;
/** Neighbouring pieces overlap for this long and fade into each other, sample on sample. */
const SEAM_SECONDS = 0.003;
/** The fade at both ends of the loop, as a natively looped track has (music.ts). */
const EDGE_SECONDS = 0.005;
/** A start in the past would shift the first piece against the second. The app's clock reaches a mirrored game late. */
const START_LEAD = 0.02;
const MIRRORED_START_LEAD = 0.25;

export interface StreamOptions {
  /** Seconds into the track. */
  offset?: number;
  /** Without one the whole track loops. */
  loop?: [number, number];
}

export interface StreamVoice {
  /** Call it once. Without a time it starts as soon as it can. */
  start(output: AudioNode, at?: number): void;
  stop(at?: number): void;
}

/** The soonest a prepared stream can start: pass it to several streams that belong together. */
export function streamStartTime(context: BaseAudioContext): number {
  const mirrored = Reflect.get(globalThis, '__ogmAudioOutput') === true;
  return context.currentTime + (mirrored ? MIRRORED_START_LEAD : START_LEAD);
}

/** Bytes `from` to `to` (exclusive) of the file. */
export type ReadRange = (from: number, to: number) => Promise<ArrayBuffer>;

export class MusicStream {
  readonly duration: number;
  /** The file's bytes so far, from its start: all of it unless it is read as it plays. */
  private bytes: ArrayBuffer;
  private index: Mp3Index;
  private reading: Promise<void> = Promise.resolve();

  private constructor(
    bytes: ArrayBuffer,
    index: Mp3Index,
    private readonly total = bytes.byteLength,
    private readonly read?: ReadRange,
  ) {
    this.bytes = bytes;
    this.index = index;
    this.duration = index.length / index.sampleRate;
  }

  /** Null when the track is short or is not an MP3 that can be cut: decode it whole. */
  static open(bytes: ArrayBuffer): MusicStream | null {
    const index = indexMp3(bytes);
    return index && index.length / index.sampleRate >= MIN_SECONDS ? new MusicStream(bytes, index) : null;
  }

  /**
   * A long track of `total` bytes from its first bytes (`head`), the rest read as the playhead nears it, so that the
   * track takes no more of a slow line than it plays. Null as open() is, and for a file whose tag names no frame count.
   */
  static openRanged(head: ArrayBuffer, total: number, read: ReadRange): MusicStream | null {
    if (head.byteLength >= total) return MusicStream.open(head);
    const index = indexMp3(head, true);
    return index && index.length / index.sampleRate >= MIN_SECONDS ? new MusicStream(head, index, total, read) : null;
  }

  /** Reads on until frame `last` has all of its bytes, one read at a time for every voice. */
  private have(last: number): Promise<void> {
    // A failed read fails its piece only: the next one tries again.
    this.reading = this.reading
      .catch(() => {})
      .then(async () => {
        while (this.read && this.index.offsets.length - 1 < last && this.bytes.byteLength < this.total) {
          const { offsets } = this.index;
          const known = offsets.length - 1;
          const perFrame = (offsets[known]! - offsets[0]!) / known;
          const from = this.bytes.byteLength;
          const to = Math.min(this.total, Math.ceil(from + (last - known + LEAD_FRAMES) * perFrame));
          const part = await this.read(from, to);
          if (part.byteLength !== to - from)
            throw new Error(`audio stream: asked for ${to - from} bytes, got ${part.byteLength}`);
          const more = new Uint8Array(to);
          more.set(new Uint8Array(this.bytes));
          more.set(new Uint8Array(part), from);
          // Indexed as a part even when it is all: its length stays the one its tag named, and a long tag at its end is
          // no reason to lose it now that it plays.
          const index = indexMp3(more.buffer, true);
          if (!index) throw new Error('audio stream: the rest of the file is not the MP3 its start was');
          this.bytes = more.buffer;
          this.index = index;
        }
      });
    return this.reading;
  }

  /** Decode the first piece, so that the start can be timed. Rejects when the browser cannot decode it. */
  async prepare(context: BaseAudioContext, options: StreamOptions = {}): Promise<StreamVoice> {
    const voice = new Voice(this, context, options);
    await voice.prepare();
    return voice;
  }

  /** Samples `from` to `to` of the track at the context's rate, in new arrays. */
  async decode(context: BaseAudioContext, from: number, to: number): Promise<Float32Array<ArrayBuffer>[]> {
    const { sampleRate, samplesPerFrame, start, frames } = this.index;
    const ratio = context.sampleRate / sampleRate;
    // Each piece is resampled on its own, from its first frame. Pieces share one sample grid only if they begin a whole
    // number of grid periods apart: 49 frames from 44.1 to 48 kHz. Off the grid a piece is a fraction of a sample out.
    const rate = context.sampleRate;
    const grid = Number.isInteger(rate) ? sampleRate / gcd(samplesPerFrame * rate, sampleRate) : 1;
    const lead = Math.floor((start + from / ratio) / samplesPerFrame) - LEAD_FRAMES;
    const first = Math.max(0, Math.floor(lead / grid) * grid);
    await this.have(Math.min(frames, Math.ceil((start + to / ratio) / samplesPerFrame) + TAIL_FRAMES));
    // A tag may name more frames than the file has.
    const { offsets } = this.index;
    const last = Math.min(offsets.length - 1, Math.ceil((start + to / ratio) / samplesPerFrame) + TAIL_FRAMES);
    const decoded = await context.decodeAudioData(this.bytes.slice(offsets[first]!, offsets[last]!));
    // Counted from the start, every piece rounds alike. A decoder may drop the first frames, whose predecessors are
    // missing: then count from the end, as the two counts differ by whole frames rather than a rounding.
    const fromStart = Math.round((start - first * samplesPerFrame) * ratio + from);
    const fromEnd = Math.round(decoded.length - (last * samplesPerFrame - start) * ratio + from);
    const skip = Math.abs(fromStart - fromEnd) <= 1 ? fromStart : fromEnd;
    return Array.from({ length: decoded.numberOfChannels }, (_, channel) => {
      const samples = new Float32Array(to - from);
      const begin = Math.max(0, skip);
      samples.set(decoded.getChannelData(channel).subarray(begin, skip + to - from), begin - skip);
      return samples;
    });
  }
}

interface Piece {
  buffer: AudioBuffer;
  /** Samples until the next piece starts. */
  length: number;
}

class Voice implements StreamVoice {
  private readonly rate: number;
  private readonly loop: [number, number];
  private readonly sources = new Set<AudioBufferSourceNode>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private output: AudioNode | undefined;
  private first: Piece | undefined;
  /** Where the next piece begins in the track, and whether it follows the last one without a jump. */
  private position: number;
  private continues = false;
  /** Context time of the first piece. Pieces follow each other by whole samples from here. */
  private origin = 0;
  private scheduled = 0;
  private stopAt = Infinity;
  private failures = 0;

  constructor(
    private readonly stream: MusicStream,
    private readonly context: BaseAudioContext,
    { offset = 0, loop }: StreamOptions,
  ) {
    this.rate = context.sampleRate;
    const end = Math.floor(stream.duration * this.rate);
    const [loopStart, loopEnd] = loop ?? [0, stream.duration];
    this.loop = [Math.round(loopStart * this.rate), Math.min(end, Math.round(loopEnd * this.rate))];
    if (!(this.loop[1] - this.loop[0] >= this.rate)) this.loop = [0, end];
    this.position = Math.min(Math.max(0, Math.round(offset * this.rate)), this.loop[1] - 1);
  }

  async prepare(): Promise<void> {
    this.first = await this.decode(FIRST_SECONDS);
  }

  start(output: AudioNode, at = streamStartTime(this.context)): void {
    this.output = output;
    this.origin = this.onGrid(at);
    this.play(this.first!);
    this.first = undefined;
    void this.pump();
  }

  stop(at = 0): void {
    this.stopAt = Math.min(this.stopAt, at);
    for (const source of this.sources) source.stop(at);
    if (at <= this.context.currentTime) clearTimeout(this.timer);
  }

  private onGrid(time: number): number {
    return Math.ceil(time * this.rate) / this.rate;
  }

  private get end(): number {
    return this.origin + this.scheduled / this.rate;
  }

  private async pump(): Promise<void> {
    while (this.end < this.stopAt && this.context.currentTime < this.stopAt) {
      if (this.end - this.context.currentTime <= AHEAD_SECONDS) {
        const piece = await this.decode(PIECE_SECONDS).catch((error: unknown) => console.warn('audio stream', error));
        if (this.context.currentTime >= this.stopAt) return;
        if (piece) {
          this.failures = 0;
          this.play(piece);
          continue;
        }
        this.failures += 1;
      }
      // A piece that fails (a read of a ranged track, #4416) is tried again less and less often.
      this.timer = setTimeout(() => void this.pump(), Math.min(TICK_MS * 2 ** this.failures, MAX_RETRY_MS));
      return;
    }
  }

  private async decode(seconds: number): Promise<Piece> {
    const [loopStart, loopEnd] = this.loop;
    const from = this.position;
    const size = Math.round(seconds * this.rate);
    // A short rest joins this piece.
    const to = loopEnd - from - size < 2 * this.rate ? loopEnd : from + size;
    const seam = Math.round(SEAM_SECONDS * this.rate);
    const edge = Math.round(EDGE_SECONDS * this.rate);
    const over = to < loopEnd ? seam : 0;
    const channels = await this.stream.decode(this.context, from, to + over);
    for (const samples of channels) fade(samples, this.continues ? seam : edge, over || edge);
    const buffer = this.context.createBuffer(channels.length, to + over - from, this.rate);
    channels.forEach((samples, channel) => buffer.copyToChannel(samples, channel));
    // On iPhone the app plays the piece: this lets the game's frame pass it on without keeping a copy (games-host).
    Reflect.set(buffer, 'ogmPlaysOnce', true);
    this.continues = to < loopEnd;
    this.position = this.continues ? to : loopStart;
    return { buffer, length: to - from };
  }

  private play({ buffer, length }: Piece): void {
    // Decoding fell behind: go on from the same place, a moment later.
    if (this.end < this.context.currentTime) this.origin += this.onGrid(streamStartTime(this.context)) - this.end;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output!);
    source.start(this.end);
    if (this.stopAt < Infinity) source.stop(this.stopAt);
    this.scheduled += length;
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
    };
  }
}

function fade(samples: Float32Array, fadeIn: number, fadeOut: number): void {
  for (let i = 0; i < fadeIn && i < samples.length; i += 1) samples[i]! *= i / fadeIn;
  for (let i = 0; i < fadeOut && i < samples.length; i += 1) samples[samples.length - fadeOut + i]! *= 1 - i / fadeOut;
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}
