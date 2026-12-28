import { describe, expect, it, vi } from 'vitest';

import { channels, FakeBufferSource, loadedGame, send } from './audio-output.test-support.js';

describe('host-owned game audio keeps reporting ended sounds', () => {
  /* #4325: the frame takes only the first port it gets, and the app cannot tell which one that was. */
  it('keeps the session the frame already holds when it reconnects', async () => {
    const { app, reconnect, postMessage, stop } = loadedGame();
    reconnect();
    expect(postMessage).toHaveBeenCalledTimes(2);
    const held = channels[0]!.port1;
    held.onmessage?.({
      data: {
        ops: [
          ['context', 1],
          ['node', 2, 1, 'createBufferSource', []],
          ['call', 2, 'start', []],
        ],
      },
    });
    expect(held.close).not.toHaveBeenCalled();
    (app.made[1] as FakeBufferSource).onended?.();
    await Promise.resolve();
    expect(held.postMessage).toHaveBeenCalledWith({ ended: [2] });
    /* The frame spoke on the first port, so the second one was never taken. */
    expect(channels[1]!.port1.close).toHaveBeenCalledOnce();
    stop();
    expect(held.close).toHaveBeenCalledOnce();
  });

  it('drops the lost port once a delayed bootstrap speaks on the second one, and both on a reload', () => {
    const { iframe, reconnect } = loadedGame();
    reconnect();
    expect(channels[0]!.port1.close).not.toHaveBeenCalled();
    send(['context', 1]);
    expect(channels[0]!.port1.close).toHaveBeenCalledOnce();
    expect(channels[1]!.port1.close).not.toHaveBeenCalled();
    reconnect();
    iframe.dispatchEvent(new Event('load'));
    expect(channels[1]!.port1.close).toHaveBeenCalledOnce();
    expect(channels[2]!.port1.close).toHaveBeenCalledOnce();
    expect(channels[3]!.port1.close).not.toHaveBeenCalled();
  });

  /* #4325: the frame drops its own `ended` and waits for the app's, so a sound the app never starts must still end. */
  it.each([
    ['whose buffer fails to decode', ['encoded', 4, new ArrayBuffer(8)]],
    ['whose samples the app rejects', ['pcm', 4, 1, [new Float32Array(8)]]],
  ])('reports a sound %s as ended', async (_name, bufferOp) => {
    const { app, onStart } = loadedGame();
    vi.mocked(app.context.decodeAudioData).mockRejectedValue(new Error('EncodingError'));
    send(
      ['context', 1],
      ['node', 3, 1, 'createBufferSource', []],
      bufferOp,
      ['set', 3, 'buffer', { buffer: 4 }],
      ['call', 3, 'start', [0]],
    );
    await vi.waitFor(() => expect(channels[0]!.port1.postMessage).toHaveBeenCalledWith({ ended: [3] }));
    expect((app.made[1] as FakeBufferSource).starts).toEqual([]);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('reports a source that became a pass-through gain, or whose start the app refuses, as ended', async () => {
    const { app } = loadedGame();
    send(['context', 1], ['node', 2, 1, 'createUnknownSource', []], ['node', 3, 1, 'createBufferSource', []]);
    (app.made[2] as FakeBufferSource).start = () => {
      throw new RangeError('refused');
    };
    send(['call', 2, 'start', []], ['call', 3, 'start', []], ['call', 2, 'start', []]);
    await Promise.resolve();
    expect(channels[0]!.port1.postMessage).toHaveBeenCalledWith({ ended: [2, 3] });
    expect(
      channels[0]!.port1.postMessage.mock.calls.filter(([message]) => 'ended' in (message as object)),
    ).toHaveLength(1);
  });

  it('ends a looping sound it cannot play only when the game stops it, as a playing loop would', async () => {
    const { app } = loadedGame();
    vi.mocked(app.context.decodeAudioData).mockRejectedValue(new Error('EncodingError'));
    send(
      ['context', 1],
      ['node', 3, 1, 'createBufferSource', []],
      ['encoded', 4, new ArrayBuffer(8)],
      ['set', 3, 'buffer', { buffer: 4 }],
      ['set', 3, 'loop', true],
      ['call', 3, 'start', [0]],
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels[0]!.port1.postMessage).not.toHaveBeenCalledWith({ ended: [3] });
    send(['call', 3, 'stop', []]);
    await vi.waitFor(() => expect(channels[0]!.port1.postMessage).toHaveBeenCalledWith({ ended: [3] }));
  });
});
