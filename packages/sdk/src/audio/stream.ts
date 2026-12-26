import { indexMp3, type Mp3Index } from './mp3.js';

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

export interface StreamStart {
  /** Context time of the first sample. */
  at?: number;
  /** Seconds into the track. */
  offset?: number;
  /** Without one the whole track loops. */
  loop?: [number, number];
}

export interface StreamVoice {
  stop(at?: number): void;
}

/** The soonest a stream can start: pass it to several streams that belong together. */
export function streamStartTime(context: BaseAudioContext): number {
  const mirrored = Reflect.get(globalThis, '__ogmAudioOutput') === true;
  return context.currentTime + (mirrored ? MIRRORED_START_LEAD : START_LEAD);
}

export class MusicStream {
  readonly duration: number;

  private constructor(
    private readonly bytes: ArrayBuffer,
    private readonly index: Mp3Index,
  ) {
    this.duration = index.length / index.sampleRate;
  }

  /** Null when the track is short or is not an MP3 that can be cut: decode it whole. */
  static open(bytes: ArrayBuffer): MusicStream | null {
    const index = indexMp3(bytes);
    return index && index.length / index.sampleRate >= MIN_SECONDS ? new MusicStream(bytes, index) : null;
  }

  start(context: BaseAudioContext, output: AudioNode, options: StreamStart = {}): StreamVoice {
    return new Voice(this, context, output, options);
  }

  /** Samples `from` to `to` of the track at the context's rate, in new arrays. */
  async decode(context: BaseAudioContext, from: number, to: number): Promise<Float32Array<ArrayBuffer>[]> {
    const { sampleRate, samplesPerFrame, offsets, start } = this.index;
    const ratio = context.sampleRate / sampleRate;
    const frames = offsets.length - 1;
    const first = Math.max(0, Math.floor((start + from / ratio) / samplesPerFrame) - LEAD_FRAMES);
    const last = Math.min(frames, Math.ceil((start + to / ratio) / samplesPerFrame) + TAIL_FRAMES);
    const decoded = await context.decodeAudioData(this.bytes.slice(offsets[first]!, offsets[last]!));
    // Count from the end: a decoder may drop the first frames, whose predecessors are missing.
    const skip = Math.round(decoded.length - (last * samplesPerFrame - start) * ratio + from);
    return Array.from({ length: decoded.numberOfChannels }, (_, channel) => {
      const samples = new Float32Array(to - from);
      const begin = Math.max(0, skip);
      samples.set(decoded.getChannelData(channel).subarray(begin, skip + to - from), begin - skip);
      return samples;
    });
  }
}

class Voice implements StreamVoice {
  private readonly rate: number;
  private readonly loop: [number, number];
  private readonly sources = new Set<AudioBufferSourceNode>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private position: number;
  /** Context time of `position`. Pieces follow each other by whole samples from here. */
  private origin: number;
  private scheduled = 0;
  private continues = false;
  private stopAt = Infinity;

  constructor(
    private readonly stream: MusicStream,
    private readonly context: BaseAudioContext,
    private readonly output: AudioNode,
    { at, offset = 0, loop }: StreamStart,
  ) {
    this.rate = context.sampleRate;
    const end = Math.floor(stream.duration * this.rate);
    const [loopStart, loopEnd] = loop ?? [0, stream.duration];
    this.loop = [Math.round(loopStart * this.rate), Math.min(end, Math.round(loopEnd * this.rate))];
    if (!(this.loop[1] - this.loop[0] >= this.rate)) this.loop = [0, end];
    this.position = Math.min(Math.max(0, Math.round(offset * this.rate)), this.loop[1] - 1);
    this.origin = this.onGrid(at ?? streamStartTime(context));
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
      if (this.scheduled && this.end - this.context.currentTime > AHEAD_SECONDS) {
        this.timer = setTimeout(() => void this.pump(), TICK_MS);
        return;
      }
      try {
        await this.next();
      } catch (error) {
        console.warn('audio stream', error);
        this.timer = setTimeout(() => void this.pump(), TICK_MS);
        return;
      }
    }
  }

  private async next(): Promise<void> {
    const [loopStart, loopEnd] = this.loop;
    const from = this.position;
    const size = Math.round((this.scheduled ? PIECE_SECONDS : FIRST_SECONDS) * this.rate);
    // A short rest joins this piece.
    const to = loopEnd - from - size < 2 * this.rate ? loopEnd : from + size;
    const seam = to < loopEnd ? Math.round(SEAM_SECONDS * this.rate) : 0;
    const channels = await this.stream.decode(this.context, from, to + seam);
    if (this.context.currentTime >= this.stopAt) return;
    const edge = Math.round(EDGE_SECONDS * this.rate);
    for (const samples of channels) {
      fade(samples, this.continues ? Math.round(SEAM_SECONDS * this.rate) : edge, seam || edge);
    }
    const buffer = this.context.createBuffer(channels.length, to + seam - from, this.rate);
    channels.forEach((samples, channel) => buffer.copyToChannel(samples, channel));
    // On iPhone the app plays the piece: this lets the game's frame pass it on without keeping a copy (games-host).
    Reflect.set(buffer, 'ogmPlaysOnce', true);
    // Decoding fell behind: go on from the same place, a moment later.
    const now = this.context.currentTime;
    if (this.end < now) this.origin += this.onGrid(streamStartTime(this.context)) - this.end;
    this.play(buffer, this.end);
    this.scheduled += to - from;
    this.continues = to < loopEnd;
    this.position = this.continues ? to : loopStart;
  }

  private play(buffer: AudioBuffer, at: number): void {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    source.start(at);
    if (this.stopAt < Infinity) source.stop(this.stopAt);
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
