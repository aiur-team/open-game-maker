import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

import { AUDIO_OUTPUT } from '../src/audio-output.js';

/**
 * The script in a page with WebKit's params: a param's object lives only while something holds it, and the next read
 * of `node.gain` makes a new one. Returns the page's context and every change that reached the host.
 */
function page() {
  class AudioParam {
    level = 1;
    get value() {
      return this.level;
    }
    set value(next: number) {
      this.level = next;
    }
    setTargetAtTime(...change: number[]) {
      this.level = change[0]!;
    }
  }
  class AudioNode {
    constructor(readonly context: unknown) {}
    connect() {}
    disconnect() {}
  }
  class GainNode extends AudioNode {
    private made: WeakRef<AudioParam> | undefined;
    get gain(): AudioParam {
      const live = this.made?.deref();
      if (live) return live;
      const next = new AudioParam();
      this.made = new WeakRef(next);
      return next;
    }
  }
  class AudioContext {
    get currentTime() {
      return 0;
    }
    get state() {
      return 'suspended';
    }
    createGain() {
      return new GainNode(this);
    }
    resume() {}
    suspend() {}
    close() {}
    dispatchEvent() {}
  }
  const changes: unknown[][] = [];
  const port = {
    onmessage: undefined,
    postMessage: ({ ops = [] }: { ops?: unknown[][] }) =>
      changes.push(...ops.filter(([kind]) => kind === 'param').map(([, , ...change]) => change)),
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const window: Record<string, unknown> = {
    AudioContext,
    AudioNode,
    AudioParam,
    GainNode,
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    parent: {},
  };
  runInNewContext(AUDIO_OUTPUT, {
    ...window,
    window,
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
  return { context: new AudioContext(), changes };
}

/* A WeakRef holds its target until the current job ends, so collect in later ones. */
async function collectGarbage(): Promise<void> {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  for (let round = 0; round < 3; round++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
}

/* An iPhone player's volume sliders and Mute did nothing: the changes stopped at the first garbage collection. */
it('still passes volume changes on after the browser dropped the param objects nobody holds', async () => {
  const { context, changes } = page();
  const master = context.createGain();
  await collectGarbage();
  master.gain.setTargetAtTime(0, 0, 0.05);
  master.gain.value = 0.5;
  await Promise.resolve();
  expect(changes).toEqual([
    ['setTargetAtTime', [0, 0, 0.05]],
    ['value', [0.5]],
  ]);
});
