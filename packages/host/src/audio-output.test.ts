import { describe, expect, it, vi } from 'vitest';

import { channels, fakeContext, FakeBufferSource, FakeGain, loadedGame, send } from './audio-output.test-support.js';
import { hostAudioOutput } from './audio-output.js';

describe('host-owned game audio', () => {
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

  it('hands each loaded game document a port and tells it the app clock, so the game sees running audio', () => {
    const { postMessage, iframe, stop } = loadedGame();
    expect(postMessage).toHaveBeenCalledWith({ ogmAudioOutput: 'host' }, '*', [channels[0]!.port2]);
    expect(channels[0]!.port1.postMessage).toHaveBeenCalledWith({ clock: { time: 12, state: 'running' } });

    // A reload (Try again) gets a fresh port and closes the old one; after dispose nothing more is posted.
    iframe.dispatchEvent(new Event('load'));
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(channels[0]!.port1.close).toHaveBeenCalled();
    stop();
    iframe.dispatchEvent(new Event('load'));
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it('holds an editor entry: no port (so the game clock stays stopped and music cannot advance) until release', () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(() => undefined);
    const app = fakeContext();
    const output = hostAudioOutput(iframe, { context: app.context, destination: app.destination, held: true });
    iframe.dispatchEvent(new Event('load'));
    expect(postMessage).not.toHaveBeenCalled();
    output.release();
    expect(postMessage).toHaveBeenCalledWith({ ogmAudioOutput: 'host' }, '*', [channels[0]!.port2]);
    output.release();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('rebuilds the game graph on the app context and plays it to the app destination', async () => {
    const { app, onStart } = loadedGame();
    send(
      ['context', 1],
      ['node', 2, 1, 'createGain', []],
      ['connect', 2, { destination: 1 }, []],
      ['param', [2, 'gain'], 'setTargetAtTime', [0.8, 12, 0.05]],
      ['node', 3, 1, 'createBufferSource', []],
      ['encoded', 4, new ArrayBuffer(8)],
      ['set', 3, 'buffer', { buffer: 4 }],
      ['set', 3, 'loop', true],
      ['connect', 3, { node: 2 }, []],
      ['call', 3, 'start', [0]],
    );
    const [out, gain, source] = app.made as [FakeGain, FakeGain, FakeBufferSource];
    expect(out.connections).toEqual([app.destination]);
    expect(gain.connections).toEqual([out]);
    expect(gain.gain.calls).toEqual([['setTargetAtTime', 0.8, 12, 0.05]]);
    expect(source.connections).toEqual([gain]);
    expect(source.loop).toBe(true);
    // Starting a null buffer can end the source before Chromium decodes the track.
    expect(source.starts).toEqual([]);
    await vi.waitFor(() => expect(source.starts).toEqual([[0]]));
    expect(source.buffer).toEqual({ duration: 30 });
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("does not count the SDK's one-sample unlock blip as the game's sound starting", async () => {
    const { onStart } = loadedGame();
    send(
      ['context', 1],
      ['node', 2, 1, 'createBufferSource', []],
      ['pcm', 3, 22_050, [new Float32Array(1)]],
      ['set', 2, 'buffer', { buffer: 3 }],
      ['connect', 2, { destination: 1 }, []],
      ['call', 2, 'start', [0]],
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('signals a sound scheduled for later only when it plays, so the loading music keeps playing until then', async () => {
    vi.useFakeTimers();
    try {
      const { onStart } = loadedGame();
      send(
        ['context', 1],
        ['node', 2, 1, 'createBufferSource', []],
        ['pcm', 3, 22_050, [new Float32Array(22_050)]],
        ['set', 2, 'buffer', { buffer: 3 }],
        ['connect', 2, { destination: 1 }, []],
        ['call', 2, 'start', [14]],
      );
      await vi.advanceTimersByTimeAsync(1_900);
      expect(onStart).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(onStart).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports each ended source back to the frame, which fires its onended', async () => {
    const { app } = loadedGame();
    send(['context', 1], ['node', 2, 1, 'createBufferSource', []], ['call', 2, 'start', []]);
    (app.made[1] as FakeBufferSource).onended?.();
    await Promise.resolve();
    expect(channels[0]!.port1.postMessage).toHaveBeenCalledWith({ ended: [2] });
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

  it('replays only audio factories, source start/stop and attributes, never what the frame names', () => {
    const { app } = loadedGame();
    send(
      ['context', 1],
      ['node', 2, 1, 'close', []],
      ['node', 3, 1, 'createMediaElementSource', []],
      ['node', 4, 1, 'createBufferSource', []],
      ['connect', 4, { destination: 1 }, []],
      ['call', 4, 'disconnect', []],
      ['call', 4, 'connect', []],
      ['set', 4, 'onended', 'alert(1)'],
      ['set', 4, 'start', 1],
      ['set', 4, '__proto__', {}],
      ['set', 4, 'missing', 1],
    );
    expect(app.context.close).not.toHaveBeenCalled();
    // A media element source becomes a pass-through gain; the frame's elements never reach the app.
    expect(app.made.map((made) => made.constructor.name)).toEqual(['FakeGain', 'FakeGain', 'FakeBufferSource']);
    const source = app.made[2] as FakeBufferSource;
    expect(source.connections).toEqual([app.made[0]]);
    expect(Object.getPrototypeOf(source)).toBe(FakeBufferSource.prototype);
    expect(typeof source.onended).toBe('function');
    expect(typeof source.start).toBe('function');
    expect('missing' in source).toBe(false);
  });

  it("silences the previous game's sound when the frame loads again", () => {
    const { iframe, app } = loadedGame();
    send(['context', 1], ['node', 2, 1, 'createBufferSource', []], ['call', 2, 'start', []]);
    iframe.dispatchEvent(new Event('load'));
    expect((app.made[1] as FakeBufferSource).stopped).toBe(true);
    expect(app.made[0]!.connections).toEqual([]);
  });
});
