/** Peak amplitudes for the bars of a waveform, across all channels. */
export function waveform(buffer: AudioBuffer, bars = 56): number[] {
  if (!Number.isInteger(bars) || bars < 1) throw new RangeError('Bar count must be positive');
  const peaks = new Array<number>(bars).fill(0);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) {
      const bar = Math.min(bars - 1, Math.floor((i * bars) / samples.length));
      peaks[bar] = Math.max(peaks[bar]!, Math.abs(samples[i]!));
    }
  }
  return peaks;
}

/** Preview sources run on the same audio clock; gain changes select the audible source. */
export class AudioPreviewEngine {
  private readonly buffers: (AudioBuffer | undefined)[];
  private sources: AudioBufferSourceNode[] = [];
  private gains: GainNode[] = [];
  private startedAt = 0;
  private offset = 0;
  private selected: number;
  private playing = false;
  private desiredPlaying = false;
  private looping = true;
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly context: AudioContext,
    buffers: readonly (AudioBuffer | undefined)[],
  ) {
    if (buffers.length > 2 || (!buffers[0] && !buffers[1])) throw new RangeError('Expected one or two tracks');
    this.buffers = [...buffers];
    this.selected = buffers[0] ? 0 : 1;
  }

  get position(): number {
    return this.offset + (this.playing ? this.context.currentTime - this.startedAt : 0);
  }

  async play(): Promise<void> {
    if (this.disposed) return;
    this.desiredPlaying = true;
    if (this.playing) return;
    const generation = ++this.generation;
    try {
      await this.context.resume();
    } catch (error) {
      if (generation === this.generation) this.desiredPlaying = false;
      throw error;
    }
    if (this.playing || !this.desiredPlaying || this.disposed || generation !== this.generation) return;
    if (!this.looping && this.offset >= this.buffers[this.selected]!.duration) this.offset = 0;
    this.startedAt = this.context.currentTime;
    try {
      this.buffers.forEach((buffer, index) => {
        if (buffer) this.startSource(index, buffer, this.startedAt, this.offset);
      });
    } catch (error) {
      this.desiredPlaying = false;
      this.stopSources();
      throw error;
    }
    this.playing = true;
  }

  addTrack(index: number, buffer: AudioBuffer): void {
    if (this.disposed) return;
    if ((index !== 0 && index !== 1) || this.buffers[index]) throw new RangeError('Invalid track');
    if (this.playing) {
      const now = this.context.currentTime;
      this.startSource(index, buffer, now, this.offset + (now - this.startedAt));
    }
    this.buffers[index] = buffer;
  }

  pause(): void {
    this.desiredPlaying = false;
    if (this.playing) this.offset = this.position;
    this.stopSources();
  }

  async seek(seconds: number): Promise<void> {
    if (!Number.isFinite(seconds)) throw new RangeError('Position must be finite');
    const playing = this.desiredPlaying;
    this.stopSources();
    this.offset = Math.max(0, seconds);
    if (playing && (this.looping || this.offset < this.buffers[this.selected]!.duration)) await this.play();
    else if (playing) this.desiredPlaying = false;
  }

  select(index: number): void {
    if (!Number.isInteger(index) || !this.buffers[index]) throw new RangeError('Invalid track');
    this.selected = index;
    const now = this.context.currentTime;
    this.gains.forEach((gain, i) => gain.gain.setValueAtTime(i === index ? 1 : 0, now));
  }

  setLoop(loop: boolean): void {
    if (this.looping && !loop) {
      this.offset = this.position % this.buffers[this.selected]!.duration;
      if (this.playing) this.startedAt = this.context.currentTime;
    }
    this.looping = loop;
    this.sources.forEach((source) => {
      source.loop = loop;
    });
  }

  dispose(): void {
    this.disposed = true;
    this.desiredPlaying = false;
    this.stopSources();
    void this.context.close().catch(() => {});
  }

  private startSource(index: number, buffer: AudioBuffer, when: number, offset: number): void {
    const source = this.context.createBufferSource();
    let gain: GainNode | undefined;
    try {
      gain = this.context.createGain();
      source.buffer = buffer;
      source.loop = this.looping;
      gain.gain.value = index === this.selected ? 1 : 0;
      source.connect(gain).connect(this.context.destination);
      source.start(when, Math.min(this.looping ? offset % buffer.duration : offset, buffer.duration));
    } catch (error) {
      this.releaseSource(source, gain);
      throw error;
    }
    this.sources[index] = source;
    this.gains[index] = gain;
  }

  private releaseSource(source: AudioBufferSourceNode, gain?: GainNode): void {
    try {
      source.stop();
    } catch {
      // A source that failed before starting still needs disconnecting.
    }
    source.disconnect();
    gain?.disconnect();
  }

  private stopSources(): void {
    this.generation++;
    this.sources.forEach((source, index) => this.releaseSource(source, this.gains[index]));
    this.sources = [];
    this.gains = [];
    this.playing = false;
  }
}
