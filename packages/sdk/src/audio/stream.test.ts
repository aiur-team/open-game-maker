import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAudio } from './index.js';
import { indexMp3 } from './mp3.js';
import { MusicStream } from './stream.js';
import {
  FakeAudioBuffer,
  FakeAudioContext,
  FakeGainNode,
  FakeWindow,
  asWindow,
  contextConstructor,
} from './test/fake-audio.js';

const RATE = 48_000;
const SAMPLES = 1152;
/** 128 kbps, 48 kHz, stereo. */
const FRAME_BYTES = 384;

/** Silent frames, each with its own number in its body, after an Info tag as LAME and ffmpeg write it. */
function mp3(frames: number, { delay = 576, padding = 1000, id3 = true, tag = true, count = false } = {}): ArrayBuffer {
  const parts: Uint8Array[] = [];
  if (id3) parts.push(Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...new Array<number>(20).fill(0)]));
  const frame = () => {
    const bytes = new Uint8Array(FRAME_BYTES);
    bytes.set([0xff, 0xfb, 0x94, 0x00]);
    return bytes;
  };
  if (tag) {
    const info = frame();
    info.set(new TextEncoder().encode('Info'), 36);
    // count: the tag names the number of frames (flag 1), as LAME and ffmpeg write it.
    const lame = count ? 48 : 44;
    if (count) {
      info[43] = 1;
      new DataView(info.buffer).setUint32(44, frames);
    }
    info.set(new TextEncoder().encode('Lavc61'), lame);
    const packed = (delay << 12) | padding;
    info.set([packed >> 16, (packed >> 8) & 255, packed & 255], lame + 21);
    parts.push(info);
  }
  for (let number = 0; number < frames; number += 1) {
    const bytes = frame();
    new DataView(bytes.buffer).setUint32(100, number);
    parts.push(bytes);
  }
  parts.push(new TextEncoder().encode('TAG'.padEnd(128)));
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all.buffer;
}

/**
 * A decoder whose sample n of the file has the value n, and that drops the first `lost` frames it is given, as some do
 * when the frames before them are missing.
 */
class Context extends FakeAudioContext {
  override sampleRate = RATE;
  lost = 0;
  decodes: number[] = [];
  override async decodeAudioData(bytes?: ArrayBuffer): Promise<FakeAudioBuffer> {
    const frames = bytes!.byteLength / FRAME_BYTES;
    const first = new DataView(bytes!).getUint32(100) + this.lost;
    this.decodes.push(frames);
    const buffer = new FakeAudioBuffer((frames - this.lost) * SAMPLES, RATE, 2);
    for (const channel of buffer.channels) for (let i = 0; i < channel.length; i += 1) channel[i] = first * SAMPLES + i;
    return buffer;
  }
}

const seconds = (value: number) => Math.ceil((value * RATE) / SAMPLES);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('cutting an MP3', () => {
  it('finds the frames and the music between the delay and the padding', () => {
    const index = indexMp3(mp3(100))!;
    expect(index).toMatchObject({ sampleRate: RATE, channels: 2, samplesPerFrame: SAMPLES, start: 576 + 529 });
    expect(index.offsets).toHaveLength(101);
    expect(index.offsets[0]).toBe(30 + FRAME_BYTES);
    expect(index.length).toBe(100 * SAMPLES - 576 - 1000);
  });

  it('leaves short music and anything else than a clean MP3 to a whole decode', () => {
    expect(MusicStream.open(mp3(seconds(20)))).toBeNull();
    expect(MusicStream.open(new TextEncoder().encode('OggS'.padEnd(9000)).buffer)).toBeNull();
    const broken = new Uint8Array(mp3(seconds(60)));
    broken.fill(0, broken.length / 2, broken.length / 2 + 500);
    expect(MusicStream.open(broken.buffer)).toBeNull();
  });
});

/** Let the context play until then. */
async function heard(context: Context, until: number): Promise<void> {
  while (context.currentTime < until) {
    await vi.advanceTimersByTimeAsync(500);
    context.currentTime += 0.5;
  }
}
/** What was heard: one value per context sample, from the first start on. */
function render(context: Context): { origin: number; sound: Float32Array } {
  const starts = context.sources.map((source) => source.starts[0]![0]);
  const origin = starts[0]!;
  const last = context.sources.at(-1)!;
  const sound = new Float32Array(Math.round((starts.at(-1)! - origin) * RATE) + last.buffer!.length);
  context.sources.forEach((source, index) => {
    const at = Math.round((starts[index]! - origin) * RATE);
    const piece = source.buffer!.channels[0]!;
    for (let i = 0; i < piece.length; i += 1) sound[at + i]! += piece[i]!;
  });
  return { origin, sound };
}
async function play(context: Context, stream: MusicStream, options = {}) {
  const voice = await stream.prepare(context as unknown as AudioContext, options);
  voice.start(new FakeGainNode() as unknown as AudioNode);
  return voice;
}

describe('playing a stream', () => {
  for (const lost of [0, 1])
    it(`plays every sample in order across its seams (decoder that drops ${lost} frames)`, async () => {
      const context = new Context();
      context.lost = lost;
      await play(context, MusicStream.open(mp3(seconds(60)))!);
      await heard(context, 30);
      const { sound } = render(context);
      const start = 576 + 529;
      let worst = 0;
      for (let i = 1000; i < 25 * RATE; i += 1) worst = Math.max(worst, Math.abs(sound[i]! - (start + i)));
      expect(worst).toBeLessThan(1);
    });

  it('goes from the end of the loop to its start without a gap', async () => {
    const context = new Context();
    await play(context, MusicStream.open(mp3(seconds(60)))!, { loop: [10, 24] });
    await heard(context, 50);
    const { sound } = render(context);
    const start = 576 + 529;
    const edge = 0.006 * RATE;
    for (const [at, value] of [
      [24 * RATE - edge, 24 * RATE - edge],
      [24 * RATE + edge, 10 * RATE + edge],
      [38 * RATE + edge, 10 * RATE + edge],
    ])
      expect(Math.abs(sound[at!]! - (start + value!))).toBeLessThan(1);
  });

  it('starts with a small piece, stays ahead and never holds more than a few pieces', async () => {
    const context = new Context();
    await play(context, MusicStream.open(mp3(seconds(300)))!);
    await vi.advanceTimersByTimeAsync(0);
    expect(context.decodes[0]).toBeLessThan(seconds(5));
    for (let time = context.currentTime; time < 120; time += 0.5) {
      await vi.advanceTimersByTimeAsync(500);
      context.currentTime += 0.5;
      const live = context.sources.map((source) => {
        const from = source.starts[0]![0];
        return [from, from + source.buffer!.length / RATE] as const;
      });
      const end = Math.max(...live.map(([, to]) => to));
      expect(end - context.currentTime).toBeGreaterThan(10);
      const held = live.filter(([, to]) => to > context.currentTime);
      expect(held.reduce((sum, [from, to]) => sum + to - from, 0)).toBeLessThan(40);
    }
  });

  it('decodes nothing while the context stands still, and goes on where it was', async () => {
    const context = new Context();
    await play(context, MusicStream.open(mp3(seconds(300)))!);
    await heard(context, 10);
    const pieces = context.sources.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(context.sources).toHaveLength(pieces);
    await heard(context, 30);
    const { sound } = render(context);
    expect(Math.abs(sound[20 * RATE]! - (576 + 529 + 20 * RATE))).toBeLessThan(1);
  });

  it('continues from the same place when decoding fell behind', async () => {
    const context = new Context();
    await play(context, MusicStream.open(mp3(seconds(300)))!);
    await vi.advanceTimersByTimeAsync(0);
    context.currentTime += 100;
    await heard(context, 130);
    const late = context.sources.find((source) => source.starts[0]![0] > 100)!;
    const before = context.sources[context.sources.indexOf(late) - 1]!;
    const from = late.buffer!.channels[0]![500]! - 500;
    expect(from).toBeCloseTo(before.buffer!.channels[0]![500]! - 500 + before.buffer!.length - 0.003 * RATE, -1);
    expect(late.starts[0]![0]).toBeGreaterThan(104);
  });

  it('stops every piece at the given time and decodes no more', async () => {
    const context = new Context();
    const voice = await play(context, MusicStream.open(mp3(seconds(300)))!);
    await vi.advanceTimersByTimeAsync(0);
    voice.stop(context.currentTime + 2.4);
    const pieces = context.sources.length;
    await heard(context, 60);
    expect(context.sources).toHaveLength(pieces);
    for (const source of context.sources) expect(source.stops).toEqual([6.4]);
  });
});

/* #4416: a long track fetched in ranges, only as far ahead as it is decoded. */
describe('a stream read as it plays', () => {
  function ranged(file: ArrayBuffer, head = 16_384) {
    const reads: [number, number][] = [];
    const read = async (from: number, to: number) => {
      reads.push([from, to]);
      return file.slice(from, to);
    };
    const fetched = () => head + reads.reduce((sum, [from, to]) => sum + to - from, 0);
    return { stream: MusicStream.openRanged(file.slice(0, head), file.byteLength, read), reads, fetched };
  }
  const bytesOf = (value: number) => seconds(value) * FRAME_BYTES;

  it('knows the whole length from the first bytes, and starts after reading little more', async () => {
    const file = mp3(seconds(300), { count: true });
    const { stream, fetched } = ranged(file);
    expect(stream?.duration).toBeCloseTo((seconds(300) * SAMPLES - 576 - 1000) / RATE, 3);
    const context = new Context();
    await play(context, stream!);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetched()).toBeLessThan(bytesOf(30));
  });

  it('reads only as far ahead as it decodes, and plays every sample in order', async () => {
    const file = mp3(seconds(300), { count: true });
    const { stream, fetched } = ranged(file);
    const context = new Context();
    await play(context, stream!);
    for (const until of [20, 40, 60]) {
      await heard(context, until);
      expect(fetched()).toBeLessThan(bytesOf(until + 30));
    }
    const { sound } = render(context);
    let worst = 0;
    for (let i = 1000; i < 55 * RATE; i += 1) worst = Math.max(worst, Math.abs(sound[i]! - (576 + 529 + i)));
    expect(worst).toBeLessThan(1);
  });

  it('loops the whole track once it has all of it', async () => {
    const file = mp3(seconds(40), { count: true });
    const { stream } = ranged(file);
    const context = new Context();
    await play(context, stream!);
    await heard(context, 70);
    const { sound } = render(context);
    const at = Math.round(stream!.duration * RATE) + 0.01 * RATE;
    expect(Math.abs(sound[at]! - (576 + 529 + 0.01 * RATE))).toBeLessThan(1);
  });

  it('tries a short read again instead of playing a gap', async () => {
    const file = mp3(seconds(300), { count: true });
    let cut = 1;
    const stream = MusicStream.openRanged(file.slice(0, 16_384), file.byteLength, async (from, to) =>
      file.slice(from, cut-- > 0 ? to - 1000 : to),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const context = new Context();
    await play(context, stream!).catch(() => {});
    await play(context, stream!);
    await heard(context, 30);
    const { sound } = render(context);
    let worst = 0;
    for (let i = 1000; i < 25 * RATE; i += 1) worst = Math.max(worst, Math.abs(sound[i]! - (576 + 529 + i)));
    expect(worst).toBeLessThan(1);
  });

  it('tries a failing read again less and less often, and goes on once it works', async () => {
    const file = mp3(seconds(300), { count: true });
    let down = true;
    const tries: number[] = [];
    const context = new Context();
    const stream = MusicStream.openRanged(file.slice(0, bytesOf(20)), file.byteLength, async (from, to) => {
      tries.push(context.currentTime);
      if (down) throw new Error('offline');
      return file.slice(from, to);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await play(context, stream!);
    await heard(context, 40);
    const gaps = tries.slice(1).map((at, i) => at - tries[i]!);
    expect(gaps.slice(-3).every((gap) => gap >= 4)).toBe(true);
    down = false;
    await heard(context, 60);
    expect(context.sources.length).toBeGreaterThan(1);
  });

  it('leaves a file whose tag names no frame count, or a short one, to a whole fetch', () => {
    expect(ranged(mp3(seconds(300))).stream).toBeNull();
    expect(ranged(mp3(seconds(20), { count: true })).stream).toBeNull();
    expect(ranged(new TextEncoder().encode('OggS'.padEnd(90_000)).buffer).stream).toBeNull();
  });
});

describe('music that is a stream', () => {
  function setup() {
    const context = new Context();
    context.state = 'running';
    const files: Record<string, ArrayBuffer> = {
      long: mp3(seconds(60)),
      other: mp3(seconds(90)),
      short: mp3(seconds(2)),
    };
    const warn = vi.fn();
    const loader = {
      audio: vi.fn(async (id: string) => {
        if (!files[id]) throw new Error(`no ${id}`);
        return new FakeAudioBuffer() as unknown as AudioBuffer;
      }),
      bytes(id: string): Promise<ArrayBuffer> {
        if (!files[id]) throw new Error(`no ${id}`);
        return Promise.resolve(files[id]);
      },
    };
    const audio = createAudio({
      rng: () => 0.5,
      loader,
      logger: { warn },
      win: asWindow(new FakeWindow()),
      AudioContextCtor: contextConstructor(context),
    });
    return { audio, context, loader, warn };
  }

  it('is never decoded whole', async () => {
    const { audio, context, loader } = setup();
    audio.music('long');
    await vi.advanceTimersByTimeAsync(10);
    expect(context.sources.length).toBeGreaterThan(0);
    expect(loader.audio).not.toHaveBeenCalled();
    expect(Math.max(...context.decodes)).toBeLessThan(seconds(20));
  });

  /* #4322 */
  it('is only fetched by preload, and decoded whole when play() first needs it', async () => {
    const { audio, context, loader } = setup();
    await audio.preload(['long']);
    expect(loader.audio).not.toHaveBeenCalled();
    audio.music('long');
    await vi.advanceTimersByTimeAsync(10);
    expect(context.sources.length).toBeGreaterThan(0);
    expect(loader.audio).not.toHaveBeenCalled();
    audio.play('long');
    await vi.advanceTimersByTimeAsync(10);
    expect(loader.audio).toHaveBeenCalledExactlyOnceWith('long');
  });

  it('leaves a short effect decoded by preload, so that play() starts it at once', async () => {
    const { audio, context, loader } = setup();
    await audio.preload(['short']);
    expect(loader.audio).toHaveBeenCalledExactlyOnceWith('short');
    audio.play('short');
    await vi.advanceTimersByTimeAsync(0);
    expect(context.sources).toHaveLength(1);
    expect(loader.audio).toHaveBeenCalledOnce();
  });

  it('starts stems together, however long each first piece takes, and plays on without a missing one', async () => {
    const { audio, context, warn } = setup();
    const decode = context.decodeAudioData.bind(context);
    let slow = 0;
    context.decodeAudioData = async (bytes) => {
      const wait = (slow += 300);
      await new Promise((resolve) => setTimeout(resolve, wait));
      context.currentTime += 0.3;
      return decode(bytes);
    };
    audio.musicStems([{ id: 'long' }, { id: 'missing' }, { id: 'other' }]);
    await vi.advanceTimersByTimeAsync(700);
    expect(context.sources).toHaveLength(2);
    const [first, second] = context.sources.map((source) => source.starts[0]![0]);
    expect(first).toBe(second);
    expect(warn).toHaveBeenCalledOnce();
  });

  it('is decoded whole after all when the browser refuses a piece', async () => {
    const { audio, context, loader } = setup();
    context.decodeAudioData = () => Promise.reject(new Error('refused'));
    audio.music('long');
    await vi.advanceTimersByTimeAsync(10);
    expect(loader.audio).toHaveBeenCalledWith('long');
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0]!.loop).toBe(true);
  });
});
