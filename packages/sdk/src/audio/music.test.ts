import { describe, expect, it, vi } from 'vitest';

import { createAudio } from './index.js';
import {
  FakeAudioBuffer,
  FakeAudioContext,
  FakeWindow,
  asAudioBuffer,
  asWindow,
  contextConstructor,
} from './test/fake-audio.js';

function setup() {
  const context = new FakeAudioContext();
  context.state = 'running';
  const loader = { audio: vi.fn(async () => asAudioBuffer(new FakeAudioBuffer())) };
  const audio = createAudio({
    rng: () => 0.5,
    loader,
    win: asWindow(new FakeWindow()),
    AudioContextCtor: contextConstructor(context),
  });
  return { audio, context };
}

describe('music playback', () => {
  it('crossfades the old track and fades in the new one', async () => {
    const { audio, context } = setup();
    audio.music('a');
    await vi.waitFor(() => expect(context.sources).toHaveLength(1));
    const oldGain = context.gains.at(-1)!;

    audio.music('b');
    await vi.waitFor(() => expect(context.sources).toHaveLength(2));

    expect(oldGain.gain.targets.at(-1)).toEqual([0, 4, 0.3]);
    expect(context.sources[0]!.stops).toEqual([6.4]);
    expect(context.gains.at(-1)!.gain.targets.at(-1)).toEqual([1, 4, 0.3]);
  });

  it('starts after the intro on a repeated loop-point track', async () => {
    const { context } = setup();
    const sourceBuffer = new FakeAudioBuffer(441_000);
    sourceBuffer.channels[0]!.fill(1);
    const loader = { audio: vi.fn(async () => asAudioBuffer(sourceBuffer)) };
    const alternate = createAudio({
      rng: () => 0.5,
      loader,
      win: asWindow(new FakeWindow()),
      AudioContextCtor: contextConstructor(context),
    });
    alternate.music('theme', { loop: [2, 8] });
    await vi.waitFor(() => expect(context.sources).toHaveLength(1));
    alternate.music(null);
    alternate.music('theme', { loop: [2, 8] });
    await vi.waitFor(() => expect(context.sources).toHaveLength(2));
    expect(context.sources[1]!.starts).toEqual([[0, 2]]);
    const looped = context.sources[0]!.buffer!;
    const data = looped.getChannelData(0);
    expect(looped).not.toBe(sourceBuffer);
    expect(data[2 * 44_100]).toBe(0);
    expect(data[8 * 44_100 - 1]).toBe(0);
    expect(data[2 * 44_100 + 220]).toBeGreaterThan(0.9);
  });

  it('starts wanted music when the context becomes running', async () => {
    const { audio, context } = setup();
    context.state = 'suspended';
    audio.music('theme');
    expect(context.sources).toHaveLength(0);

    await context.resume();
    await vi.waitFor(() => expect(context.sources).toHaveLength(1));

    context.state = 'suspended';
    await context.resume();
    expect(context.sources).toHaveLength(1);
  });

  it('plays looping stems with individual gains and stereo placement', async () => {
    const { audio, context } = setup();
    audio.musicStems(
      [
        { id: 'lead', gain: 0.2, pan: -0.5 },
        { id: 'bass', gain: 0.6 },
      ],
      { vol: 0.5, fade: 0.4, loop: [2, 8] },
    );
    await vi.waitFor(() => expect(context.sources).toHaveLength(2));

    expect(context.sources.map((source) => source.starts)).toEqual([[[0, 0]], [[0, 0]]]);
    expect(context.sources.map((source) => [source.loopStart, source.loopEnd])).toEqual([
      [2, 8],
      [2, 8],
    ]);
    expect(context.gains.slice(-2).map((gain) => gain.gain.targets.at(-1)?.[0])).toEqual([0.1, 0.3]);
    expect(context.panners).toHaveLength(1);
    expect(context.panners[0]!.pan.value).toBe(-0.5);

    audio.musicStems([]);
    expect(context.sources.map((source) => source.stops)).toEqual([[6.4], [6.4]]);
  });
});
