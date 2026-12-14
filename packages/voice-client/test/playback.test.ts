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

/** `seconds` of silent 16 kHz PCM16, tagged with the reply turn it belongs to. */
function frame(turn_id: string, seconds: number) {
  return { turn_id, format: 'pcm_16000', data_b64: Buffer.alloc(seconds * 32_000).toString('base64') };
}

describe('reply playback', () => {
  it('follows the audio clock through one turn while a later turn waits', () => {
    const { context, sources, player } = fakeContext();
    player.enqueue(frame('first', 1));
    player.enqueue(frame('first', 2));
    player.enqueue(frame('second', 1));
    context.currentTime = 0.5;
    expect(player.playback('first')).toEqual({ played: 0.5, received: 3 });
    expect(player.playback('second')).toEqual({ played: 0, received: 1 });

    context.currentTime = 1;
    sources[0]!.onended!();
    context.currentTime = 1.25;
    expect(player.playback('first')).toEqual({ played: 1.25, received: 3 });

    context.currentTime = 3;
    sources[1]!.onended!();
    expect(player.playback('first')).toBeUndefined();
    expect(player.playback('second')).toEqual({ played: 0, received: 1 });
  });

  it('reports nothing once replies are cut off or the context cannot play', () => {
    const { context, player } = fakeContext();
    player.enqueue(frame('turn', 1));
    context.state = 'suspended';
    expect(player.playback('turn')).toBeUndefined();
    context.state = 'running';
    player.stop();
    expect(player.playback('turn')).toBeUndefined();
  });
});
