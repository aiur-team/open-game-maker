import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAudio } from './index.js';
import { indexMp3 } from './mp3.js';
import { MusicStream } from './stream.js';
import { Context, FRAME_BYTES, RATE, SAMPLES, heard, mp3, play, render, seconds } from './test/stream-fixture.js';
import { FakeAudioBuffer, FakeWindow, asWindow, contextConstructor } from './test/fake-audio.js';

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
