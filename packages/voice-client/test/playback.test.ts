import { describe, expect, it } from 'vitest';
import { PcmPlayer } from '../src/audio/playback.js';

function fakeContext() {
  const sources: Array<{ onended?: () => void }> = [];
  const context = {
    state: 'running',
    currentTime: 0,
    destination: {},
    createBuffer: (_channels: number, length: number, rate: number) => ({
      duration: length / rate,
      getChannelData: () => new Float32Array(length),
    }),
    createBufferSource: () => {
      const source = { connect: () => undefined, start: () => undefined, stop: () => undefined };
      sources.push(source);
      return source;
    },
    close: async () => undefined,
  };
  return { context, sources, player: new PcmPlayer(undefined, context as unknown as AudioContext) };
}

/** `seconds` of silent 16 kHz PCM16. */
function frame(seconds: number) {
  return { format: 'pcm_16000', data_b64: Buffer.alloc(seconds * 32_000).toString('base64') };
}

describe('reply playback', () => {
  it('follows the audio clock across frames and a short gap, then starts over after silence', () => {
    const { context, sources, player } = fakeContext();
    player.enqueue(frame(1));
    player.enqueue(frame(2));
    context.currentTime = 0.5;
    expect(player.progress()).toEqual({ played: 0.5, received: 3 });

    context.currentTime = 1;
    sources[0]!.onended!();
    context.currentTime = 1.25;
    expect(player.progress()).toEqual({ played: 1.25, received: 3 });

    context.currentTime = 3;
    sources[1]!.onended!();
    context.currentTime = 4;
    expect(player.progress()).toEqual({ played: 3, received: 3 });
    player.enqueue(frame(1));
    expect(player.progress()).toEqual({ played: 3, received: 4 });

    context.currentTime = 5;
    sources[2]!.onended!();
    context.currentTime = 7;
    expect(player.progress()).toBeUndefined();
    player.enqueue(frame(1));
    expect(player.progress()).toEqual({ played: 0, received: 1 });
  });

  it('reports nothing once replies are cut off or the context cannot play', () => {
    const { context, player } = fakeContext();
    player.enqueue(frame(1));
    context.state = 'suspended';
    expect(player.progress()).toBeUndefined();
    context.state = 'running';
    context.currentTime = 0.5;
    context.state = 'interrupted';
    expect(player.progress()).toEqual({ played: 0.5, received: 1 });
    player.stop();
    expect(player.progress()).toBeUndefined();
  });
});
