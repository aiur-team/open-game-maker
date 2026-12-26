import { describe, expect, it, vi } from 'vitest';

import { FakeBufferSource, loadedGame, send } from './audio-output.test-support.js';

function pendingDecode() {
  let resolve!: (buffer: AudioBuffer) => void;
  const promise = new Promise<AudioBuffer>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}

describe('mirrored source scheduling', () => {
  it('replays a queued start and stop in order even if the frame releases the node during the decode', async () => {
    const { app, stop } = loadedGame();
    const decode = pendingDecode();
    vi.mocked(app.context.decodeAudioData).mockReturnValueOnce(decode.promise);
    send(
      ['context', 1],
      ['node', 2, 1, 'createBufferSource', []],
      ['encoded', 3, new ArrayBuffer(8)],
      ['set', 2, 'buffer', { buffer: 3 }],
      ['call', 2, 'start', [12]],
      ['call', 2, 'stop', [13]],
      ['free', 2],
      ['free', 3],
    );
    const source = app.made[1] as FakeBufferSource;
    const stopped = vi.spyOn(source, 'stop');
    expect(source.starts).toEqual([]);
    expect(stopped).not.toHaveBeenCalled();
    decode.resolve({ duration: 30 } as AudioBuffer);
    await vi.waitFor(() => expect(stopped).toHaveBeenCalledWith(13));
    expect(source.starts).toEqual([[12]]);
    expect(source.buffer).toEqual({ duration: 30 });
    stop();
  });

  it('ignores a decode that finishes after the frame has been disconnected', async () => {
    const { app, stop, onStart } = loadedGame();
    const decode = pendingDecode();
    vi.mocked(app.context.decodeAudioData).mockReturnValueOnce(decode.promise);
    send(
      ['context', 1],
      ['node', 2, 1, 'createBufferSource', []],
      ['encoded', 3, new ArrayBuffer(8)],
      ['set', 2, 'buffer', { buffer: 3 }],
      ['call', 2, 'start', []],
    );
    stop();
    decode.resolve({ duration: 30 } as AudioBuffer);
    await decode.promise;
    await Promise.resolve();
    const source = app.made[1] as FakeBufferSource;
    expect(source.starts).toEqual([]);
    expect(onStart).not.toHaveBeenCalled();
  });
});

/* A long track streams in pieces timed back to back (sdk audio/stream.ts). When the app gets a piece after its start
   time, a native late start plays it from its beginning, behind the clock, while the next piece keeps its slot: they
   overlap, then the music skips. The host plays such a piece from where the clock has reached instead. */
describe('a streamed piece that arrives late', () => {
  const RATE = 48000;
  const piece = (node: number, buffer: number, seconds: number, at: number, ...rest: number[]) => [
    ['node', node, 1, 'createBufferSource', []],
    ['pcm', buffer, RATE, [new Float32Array(Math.round(seconds * RATE))]],
    ['set', node, 'buffer', { buffer, once: true }],
    ['free', buffer],
    ['call', node, 'start', [at, ...rest]],
  ];

  it('starts from the offset the clock has reached, so it hands over to the next piece exactly on time', async () => {
    const { app, stop } = loadedGame();
    // The game timed the first piece (4 s and a 3 ms fade into the next) for 11.4 s; the app is at 12 s.
    send(['context', 1], ...piece(2, 3, 4.003, 11.4), ...piece(4, 5, 12.003, 15.4));
    const [first, second] = [app.made[1], app.made[2]] as FakeBufferSource[];
    await vi.waitFor(() => expect(second!.starts).toHaveLength(1));
    const [[when, offset]] = first!.starts as [[number, number]];
    expect(when).toBe(0);
    expect(offset).toBeCloseTo(0.6, 9);
    expect(second!.starts).toEqual([[15.4]]);
    // Where the first piece's own part ends (its last 3 ms fade under the second) is where the second begins.
    const handOver = app.context.currentTime + (4.003 - 0.003 - offset);
    expect(handOver).toBeCloseTo(15.4, 9);
    stop();
  });

  it('shortens a given duration by the same amount', async () => {
    const { app, stop } = loadedGame();
    send(['context', 1], ...piece(2, 3, 4.003, 11.5, 0.25, 3));
    const source = app.made[1] as FakeBufferSource;
    await vi.waitFor(() => expect(source.starts).toHaveLength(1));
    const [[when, offset, duration]] = source.starts as [[number, number, number]];
    expect([when, offset, duration].map((value) => +value.toFixed(9))).toEqual([0, 0.75, 2.5]);
    stop();
  });

  it('leaves other late sounds and on-time pieces as the game asked', async () => {
    const { app, stop } = loadedGame();
    send(
      ['context', 1],
      ['node', 2, 1, 'createBufferSource', []],
      ['pcm', 3, RATE, [new Float32Array(RATE)]],
      ['set', 2, 'buffer', { buffer: 3 }],
      ['call', 2, 'start', [11.4]],
      ...piece(4, 5, 4.003, 12.5),
      ...piece(6, 7, 4.003, 0),
    );
    const [effect, onTime, now] = [app.made[1], app.made[2], app.made[3]] as FakeBufferSource[];
    await vi.waitFor(() => expect(now!.starts).toHaveLength(1));
    expect(effect!.starts).toEqual([[11.4]]);
    expect(onTime!.starts).toEqual([[12.5]]);
    expect(now!.starts).toEqual([[0]]);
    stop();
  });
});
