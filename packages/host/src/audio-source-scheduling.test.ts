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
