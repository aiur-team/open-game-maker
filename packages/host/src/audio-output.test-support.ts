import { afterEach, beforeEach, vi, type Mock, type MockInstance } from 'vitest';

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
export class FakeGain extends FakeNode {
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
export class FakeBufferSource extends FakeScheduled {
  buffer: { duration: number } | null = null;
  loop = false;
}

export function fakeContext() {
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
export const channels: FakeChannel[] = [];
class FakeChannel {
  port1: {
    onmessage: ((event: { data: unknown }) => void) | null;
    postMessage: Mock;
    close: Mock;
  } = {
    onmessage: null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  port2 = {};
  constructor() {
    channels.push(this);
  }
}
export const send = (...ops: unknown[][]) => channels.at(-1)!.port1.onmessage?.({ data: { ops } });

export function loadedGame(onStart: Mock<() => void> = vi.fn()): {
  iframe: HTMLIFrameElement;
  postMessage: MockInstance<Window['postMessage']>;
  app: ReturnType<typeof fakeContext>;
  stop: () => void;
  reconnect: () => void;
  onStart: Mock<() => void>;
} {
  const iframe = document.createElement('iframe');
  document.body.append(iframe);
  const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(() => undefined);
  const app = fakeContext();
  const { stop, reconnect } = hostAudioOutput(iframe, { context: app.context, destination: app.destination, onStart });
  iframe.dispatchEvent(new Event('load'));
  return { iframe, postMessage, app, stop, reconnect, onStart };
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
