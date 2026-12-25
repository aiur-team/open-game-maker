import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { AUDIO_OUTPUT } from '../src/audio-output.js';

/** The script in a page with just enough Web Audio: `now` is the page's clock, `tick` a message from the host. */
function page() {
  let now = 0;
  const starts: number[][] = [];
  class AudioNode {
    constructor(readonly context: unknown) {}
    connect() {}
    disconnect() {}
  }
  class AudioScheduledSourceNode extends AudioNode {}
  class AudioBufferSourceNode extends AudioScheduledSourceNode {
    start(...args: number[]) {
      if (args.some((arg) => arg < 0)) throw new RangeError('offset value should be positive');
      starts.push(args);
    }
    stop() {}
  }
  class AudioContext {
    get currentTime() {
      return 0;
    }
    get state() {
      return 'suspended';
    }
    createBufferSource() {
      return new AudioBufferSourceNode(this);
    }
    resume() {}
    suspend() {}
    close() {}
    dispatchEvent() {}
  }
  class AudioParam {
    get value() {
      return 0;
    }
    set value(_next: number) {}
  }
  const listeners = new Map<string, (event: unknown) => void>();
  const port = { onmessage: undefined as ((event: unknown) => void) | undefined, postMessage() {} };
  const window: Record<string, unknown> = {
    AudioContext,
    AudioNode,
    AudioParam,
    AudioScheduledSourceNode,
    AudioBufferSourceNode,
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    parent: {},
  };
  runInNewContext(AUDIO_OUTPUT, {
    ...window,
    window,
    AudioDestinationNode: class extends AudioNode {},
    location: { search: '?audioOutput=host' },
    performance: { now: () => now },
    URLSearchParams,
    WeakRef,
    ArrayBuffer,
    Event,
    queueMicrotask,
  });
  listeners.get('message')!({ source: window.parent, ports: [port], data: { ogmAudioOutput: 'host' } });
  return {
    context: new AudioContext(),
    starts,
    wait: (ms: number) => (now += ms),
    tick: (time: number, state = 'running') => port.onmessage!({ data: { clock: { time, state } } }),
  };
}

describe("the game's sound clock", () => {
  it('follows the host between two ticks', () => {
    const { context, tick, wait } = page();
    tick(10);
    wait(200);
    expect(context.currentTime).toBeCloseTo(10.2);
  });

  it('does not run ahead while the page is in the background, and never goes back', () => {
    const { context, tick, wait } = page();
    tick(10);
    const before = context.currentTime;
    wait(60_000);
    const away = context.currentTime;
    expect(away - before).toBeLessThanOrEqual(0.5);
    tick(10.1);
    expect(context.currentTime).toBeGreaterThanOrEqual(away);
    tick(12);
    expect(context.currentTime).toBeCloseTo(12);
  });

  it('starts a sound whose offset came out negative instead of stopping the game', () => {
    const { context, starts, tick } = page();
    tick(10);
    const source = context.createBufferSource();
    expect(() => source.start(-1, -0.25)).not.toThrow();
    expect(starts).toEqual([[0, 0]]);
  });
});
