import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hostAudioOutput } from './audio-output.js';

/*
 * #1668: on iPhone a game frame's AudioContext never starts without a tap inside the frame, so the frame mirrors its
 * Web Audio graph and the host rebuilds it on the app's context. If the rebuild breaks, iPhone games go silent; if the
 * host replays whatever the untrusted frame names, a game can drive the app page. jsdom has no Web Audio, so these fakes
 * stand in; test/audio-mirror/check.ts plays real audio across two origins in Chromium and WebKit.
 */
class FakeParam {
  value = 1;
  calls: unknown[][] = [];
  setTargetAtTime(...args: unknown[]) {
    this.calls.push(['setTargetAtTime', ...args]);
  }
}
class FakeNode {
  connections: unknown[] = [];
  connect(target: unknown) {
    this.connections.push(target);
  }
  disconnect() {
    this.connections = [];
  }
}
class FakeGain extends FakeNode {
  gain = new FakeParam();
}
class FakeScheduled extends FakeNode {
  onended: (() => void) | null = null;
  starts: unknown[][] = [];
  stopped = false;
  start(...args: unknown[]) {
    this.starts.push(args);
  }
  stop() {
    this.stopped = true;
  }
}
class FakeBufferSource extends FakeScheduled {
  buffer: { duration: number } | null = null;
  loop = false;
}

function fakeContext() {
  const made: FakeNode[] = [];
  const context = {
    currentTime: 12,
    state: 'running',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    createGain: () => made[made.push(new FakeGain()) - 1],
    createBufferSource: () => made[made.push(new FakeBufferSource()) - 1],
    createBuffer: (_channels: number, length: number, sampleRate: number) => ({
      duration: length / sampleRate,
      copyToChannel: vi.fn(),
    }),
    decodeAudioData: vi.fn(() => Promise.resolve({ duration: 30 })),
    close: vi.fn(),
  };
  return { context: context as unknown as AudioContext, destination: new FakeNode() as unknown as AudioNode, made };
}

/* jsdom's MessageChannel never delivers, so each test drives the host's end of the channel directly. */
const channels: FakeChannel[] = [];
class FakeChannel {
  port1 = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  port2 = {};
  constructor() {
    channels.push(this);
  }
}
const send = (...ops: unknown[][]) => channels.at(-1)!.port1.onmessage?.({ data: { ops } });

function loadedGame(onStart = vi.fn()) {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(() => undefined);
  const app = fakeContext();
  const { stop } = hostAudioOutput(iframe, { context: app.context, destination: app.destination, onStart });
  iframe.dispatchEvent(new Event('load'));
  return { iframe, postMessage, app, stop, onStart };
}

beforeEach(() => {
  channels.length = 0;
  vi.stubGlobal('MessageChannel', FakeChannel);
  vi.stubGlobal('AudioNode', FakeNode);
  vi.stubGlobal('AudioParam', FakeParam);
  vi.stubGlobal('AudioScheduledSourceNode', FakeScheduled);
  vi.stubGlobal('AudioBufferSourceNode', FakeBufferSource);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('host-owned game audio', () => {
  it('reconnects after a delayed bootstrap installs its audio listener', () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(() => undefined);
    const app = fakeContext();
    const output = hostAudioOutput(iframe, { context: app.context, destination: app.destination });
    iframe.dispatchEvent(new Event('load'));
    output.reconnect();
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(channels[0]!.port1.close).toHaveBeenCalledOnce();
    output.stop();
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
    expect(source.starts).toEqual([[0]]);
    // The decoded track arrives after start (the spec allows one late buffer); that is when the game's sound begins.
    await Promise.resolve();
    await Promise.resolve();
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
