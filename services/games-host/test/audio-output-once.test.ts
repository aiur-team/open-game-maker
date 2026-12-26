import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

import { AUDIO_OUTPUT } from '../src/audio-output.js';

class AudioBuffer {
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {}
  getChannelData() {
    return new Float32Array(this.length).fill(0.5);
  }
}

/** The script in a page with just enough Web Audio to play a buffer; `ops` is what reached the app. */
function page() {
  class AudioNode extends EventTarget {
    constructor(readonly context: unknown) {
      super();
    }
    connect() {}
    disconnect() {}
  }
  class AudioBufferSourceNode extends AudioNode {
    private held: AudioBuffer | null = null;
    get buffer() {
      return this.held;
    }
    set buffer(value: AudioBuffer | null) {
      this.held = value;
    }
    start() {}
    stop() {}
  }
  class AudioContext {
    get currentTime() {
      return 0;
    }
    get state() {
      return 'suspended';
    }
    createBuffer(channels: number, length: number, rate: number) {
      return new AudioBuffer(channels, length, rate);
    }
    createBufferSource() {
      return new AudioBufferSourceNode(this);
    }
    decodeAudioData() {}
    resume() {}
    suspend() {}
    close() {}
    dispatchEvent() {}
  }
  const ops: unknown[][] = [];
  const port = {
    onmessage: undefined,
    postMessage: (message: { ops?: unknown[][] }) => ops.push(...(message.ops ?? [])),
  };
  const listeners = new Map<string, (event: unknown) => void>();
  class AudioParam {
    value = 0;
  }
  const window: Record<string, unknown> = {
    AudioContext,
    AudioNode,
    AudioParam,
    AudioBufferSourceNode,
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    parent: {},
  };
  runInNewContext(AUDIO_OUTPUT, {
    ...window,
    window,
    AudioBuffer,
    AudioDestinationNode: class extends AudioNode {},
    location: { search: '?audioOutput=host' },
    performance: { now: () => 0 },
    URLSearchParams,
    WeakRef,
    ArrayBuffer,
    Event,
    queueMicrotask,
  });
  listeners.get('message')!({ source: window.parent, ports: [port], data: { ogmAudioOutput: 'host' } });
  return { context: new AudioContext(), ops };
}

/* Each piece of a long track was held twice on iPhone, in the game's frame and in the app, long after it had played. */
it('hands a piece that plays once to the app and keeps no copy', async () => {
  const { context, ops } = page();
  const piece = Object.assign(context.createBuffer(2, 48_000, 48_000), { ogmPlaysOnce: true });
  const source = context.createBufferSource();
  source.buffer = piece;
  await Promise.resolve();
  const pcm = ops.find(([kind]) => kind === 'pcm')!;
  expect((pcm[3] as Float32Array[]).map((channel) => channel.length)).toEqual([48_000, 48_000]);
  const order = ops.map(([kind]) => kind);
  expect(order.indexOf('free')).toBeGreaterThan(order.indexOf('set'));
  expect(ops.find(([kind]) => kind === 'free')).toEqual(['free', pcm[1]]);
  /* The app plays a late piece from where its clock has reached, so it meets the next piece exactly (host audio-source-scheduling). */
  expect(ops.find(([kind]) => kind === 'set')).toEqual([
    'set',
    expect.any(Number),
    'buffer',
    { buffer: pcm[1], once: true },
  ]);
  expect(source.buffer).toMatchObject({ length: 1, sampleRate: 48_000 });

  /* The silent stand-in ends at once if the frame's own sound ever runs; the piece is over when the app says so. */
  let ends = 0;
  source.addEventListener('ended', () => (ends += 1));
  const native = new Event('ended');
  Object.defineProperty(native, 'isTrusted', { value: true });
  source.dispatchEvent(native);
  expect(ends).toBe(0);
  source.dispatchEvent(new Event('ended'));
  expect(ends).toBe(1);
});

it('leaves any other buffer with the game, which can play it again', async () => {
  const { context, ops } = page();
  const sound = context.createBuffer(1, 4800, 48_000);
  const source = context.createBufferSource();
  source.buffer = sound;
  await Promise.resolve();
  expect(ops.some(([kind]) => kind === 'free')).toBe(false);
  expect(ops.find(([kind]) => kind === 'set')?.[3]).not.toHaveProperty('once');
  expect(source.buffer).toBe(sound);
});
