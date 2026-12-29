import type { AudioSlot } from './now-playing.js';
import type { SampleBank } from './samples.js';
import { MusicStream, streamStartTime, type StreamVoice } from './stream.js';

export interface MusicOptions {
  fade?: number;
  vol?: number;
  loop?: [number, number];
  /** The place it plays for, so that the editor can mark it. */
  slot?: AudioSlot;
}

export interface MusicStem {
  id: string;
  gain?: number;
  pan?: number;
}

interface Track {
  name: string;
  source: { stop(at: number): void };
  gain: GainNode;
}

const LOOP_EDGE_FADE_SECONDS = 0.005;
const loopBuffers = new WeakMap<AudioBuffer, Map<string, AudioBuffer>>();

type MusicRequest = { stems: MusicStem[]; options: MusicOptions; key: string };

export class MusicPlayer {
  private readonly introDone = new Set<string>();
  private current: Track[] = [];
  private currentKey: string | null = null;
  private wanted: MusicRequest | null = null;
  private generation = 0;

  constructor(
    private readonly context: AudioContext,
    private readonly bus: GainNode,
    private readonly bank: SampleBank,
  ) {}

  play(id: string | null, options: MusicOptions = {}): void {
    this.playStems(id ? [{ id }] : [], options);
  }

  playStems(stems: MusicStem[], options: MusicOptions = {}): void {
    const layers = stems.map((stem) => ({ ...stem }));
    const key = JSON.stringify({ layers, vol: options.vol, loop: options.loop });
    this.wanted = layers.length === 0 ? null : { stems: layers, options, key };
    if (this.wanted && this.currentKey === key) return;
    this.generation += 1;
    const fade = options.fade ?? 1.2;
    this.endCurrent(fade);
    if (this.wanted && this.context.state === 'running')
      void this.start(this.wanted.stems, this.wanted.options, key, this.generation);
  }

  replay(): void {
    if (!this.wanted || this.context.state !== 'running' || this.currentKey === this.wanted.key) return;
    this.generation += 1;
    this.endCurrent(0.8);
    void this.start(this.wanted.stems, this.wanted.options, this.wanted.key, this.generation);
  }

  stop(): void {
    this.wanted = null;
    this.generation += 1;
    this.endCurrent(0);
  }

  private async start(stems: MusicStem[], options: MusicOptions, key: string, generation: number): Promise<void> {
    const { fade = 1.2, vol = 1, loop } = options;
    const loaded = await Promise.all(
      stems.map(async (stem) => ({
        stem,
        music: await this.load(stem.id, loop && this.introDone.has(stem.id) ? loop[0] : 0, loop),
      })),
    );
    if (generation !== this.generation || this.context.state !== 'running') return;

    const tracks: Track[] = [];
    // Stems belong together: when one is a stream, all start with it.
    const at = loaded.some(({ music }) => music && 'start' in music) ? streamStartTime(this.context) : 0;
    for (const { stem, music } of loaded) {
      if (!music) continue;
      const gain = this.context.createGain();
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(vol * (stem.gain ?? 1), this.context.currentTime, Math.max(fade / 4, 0.001));
      if (stem.pan !== undefined) {
        const panner = this.context.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, stem.pan));
        gain.connect(panner).connect(this.bus);
      } else gain.connect(this.bus);
      let source: Track['source'];
      if ('start' in music) {
        music.start(gain, at);
        source = music;
      } else source = this.playWhole(music, gain, at, loop && this.introDone.has(stem.id) ? loop[0] : 0, loop);
      this.introDone.add(stem.id);
      tracks.push({ name: stem.id, source, gain });
    }
    if (tracks.length === 0) return;
    this.current = tracks;
    this.currentKey = key;
  }

  /** A long track with its first piece decoded, or a whole one. */
  private async load(id: string, offset: number, loop?: [number, number]): Promise<StreamVoice | AudioBuffer | null> {
    const music = await this.bank.loadMusic(id);
    if (!(music instanceof MusicStream)) return music;
    return music.prepare(this.context, { offset, ...(loop ? { loop } : {}) }).catch(() => this.bank.load(id));
  }

  private playWhole(
    buffer: AudioBuffer,
    output: AudioNode,
    at: number,
    offset: number,
    loop?: [number, number],
  ): AudioBufferSourceNode {
    const source = this.context.createBufferSource();
    source.buffer = smoothLoopEdges(this.context, buffer, loop);
    source.loop = true;
    if (loop) [source.loopStart, source.loopEnd] = loop;
    source.connect(output);
    source.start(at, offset);
    return source;
  }

  private endCurrent(fade: number): void {
    const old = this.current;
    this.current = [];
    this.currentKey = null;
    for (const track of old) {
      track.gain.gain.cancelScheduledValues(this.context.currentTime);
      track.gain.gain.setTargetAtTime(0, this.context.currentTime, Math.max(fade / 4, 0.001));
      track.source.stop(this.context.currentTime + fade * 2);
    }
  }
}

/** Remove MP3 decoder padding discontinuities at the repeated loop edge. */
function smoothLoopEdges(context: AudioContext, buffer: AudioBuffer, loop?: [number, number]): AudioBuffer {
  const start = loop?.[0] ?? 0;
  const end = loop?.[1] ?? buffer.duration;
  const key = `${start}:${end}`;
  let variants = loopBuffers.get(buffer);
  const cached = variants?.get(key);
  if (cached) return cached;
  const fadeSamples = Math.max(1, Math.round(LOOP_EDGE_FADE_SECONDS * buffer.sampleRate));
  const startSample = Math.max(0, Math.min(buffer.length, Math.round(start * buffer.sampleRate)));
  const endSample = Math.max(startSample, Math.min(buffer.length, Math.round(end * buffer.sampleRate)));
  const copy = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const original = buffer.getChannelData(channel);
    const samples = copy.getChannelData(channel);
    samples.set(original);
    for (let i = 0; i < fadeSamples && startSample + i < endSample; i += 1) {
      const edgeGain = i / fadeSamples;
      samples[startSample + i]! *= edgeGain;
      const tail = endSample - 1 - i;
      if (tail >= startSample) samples[tail]! *= edgeGain;
    }
  }
  variants ??= new Map();
  variants.set(key, copy);
  loopBuffers.set(buffer, variants);
  return copy;
}
