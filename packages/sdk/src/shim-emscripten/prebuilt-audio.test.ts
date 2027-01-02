import { expect, it } from 'vitest';

import * as shimCore from '../shim-core/index.js';
import { capturePrebuiltAudio } from './prebuilt-audio.js';

class FakeNode {
  readonly connections: unknown[] = [];
  disconnected = false;
  connect(node: unknown) {
    this.connections.push(node);
    return node;
  }
  disconnect() {
    this.disconnected = true;
  }
}

class FakeGain extends FakeNode {
  readonly gain = { value: -1 };
}

class FakeAudioContext extends EventTarget {
  static readonly marker = 'audio';
  readonly originalDestination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly options: unknown;
  state: AudioContextState = 'suspended';
  resumes = 0;
  suspends = 0;
  closes = 0;
  constructor(options?: unknown) {
    super();
    this.options = options;
  }
  get destination() {
    return this.originalDestination;
  }
  createGain() {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  async resume() {
    this.resumes += 1;
    this.state = 'running';
  }
  async suspend() {
    this.suspends += 1;
    this.state = 'suspended';
  }
  async close() {
    this.closes += 1;
    this.state = 'closed';
  }
}

type TestPage = Window & {
  AudioContext: typeof FakeAudioContext;
  webkitAudioContext: typeof FakeAudioContext;
  navigator: { userActivation: { isActive: boolean } };
  __ogmAudioOutput: boolean;
};

function fakePage() {
  const page = new EventTarget() as TestPage;
  Object.defineProperties(page, {
    AudioContext: { configurable: true, writable: true, value: FakeAudioContext },
    webkitAudioContext: { configurable: true, writable: true, value: FakeAudioContext },
    navigator: { configurable: true, value: { userActivation: { isActive: false } } },
    __ogmAudioOutput: { configurable: true, writable: true, value: false },
  });
  return page;
}

const settings = { mute: false, volume: 0.4, textScale: 1, reduceMotion: false };

it('reaches shims of other families through shim-core', () => {
  expect(shimCore.capturePrebuiltAudio).toBe(capturePrebuiltAudio);
});

it('routes game output through the controlled master and leaves existing contexts alone', () => {
  const page = fakePage();
  const old = new page.AudioContext();
  const original = Object.getOwnPropertyDescriptor(page, 'AudioContext');
  const capture = capturePrebuiltAudio(page);
  page.__ogmAudioOutput = true;
  const context = new page.AudioContext({ sampleRate: 48000 });
  try {
    expect(page.AudioContext).toBe(page.webkitAudioContext);
    expect(context).toBeInstanceOf(FakeAudioContext);
    expect(context.options).toEqual({ sampleRate: 48000 });
    expect(page.AudioContext.marker).toBe('audio');
    const master = context.gains[0]!;
    const source = new FakeNode();
    source.connect(context.destination);
    expect(source.connections).toEqual([master]);
    expect(master.connections).toEqual([context.originalDestination]);
    capture.setVolume(settings);
    capture.setPaused(false);
    expect(context.resumes).toBe(1);
    expect(master.gain.value).toBe(0.4);
    capture.setVolume({ ...settings, mute: true });
    expect(master.gain.value).toBe(0);
    capture.setVolume({ ...settings, volume: 0.2 });
    expect(master.gain.value).toBe(0.2);
    capture.setPaused(true);
    expect(context.suspends).toBe(1);
    expect(master.gain.value).toBe(0);
  } finally {
    capture.dispose();
    capture.dispose();
  }
  expect(Object.getOwnPropertyDescriptor(page, 'AudioContext')).toEqual(original);
  expect(page.webkitAudioContext).toBe(FakeAudioContext);
  expect(context.destination).toBe(context.originalDestination);
  expect(context.closes).toBe(1);
  expect(context.gains[0]!.disconnected).toBe(true);
  expect(old.closes).toBe(0);
  expect(old.gains).toEqual([]);
});

it('preserves distinct constructor aliases and subclasses', () => {
  class WebkitContext extends FakeAudioContext {}
  const page = fakePage();
  page.webkitAudioContext = WebkitContext;
  const capture = capturePrebuiltAudio(page);
  const Wrapped = page.AudioContext;
  class GameContext extends Wrapped {}
  const game = new GameContext();
  const webkit = new page.webkitAudioContext();
  try {
    expect(game).toBeInstanceOf(GameContext);
    expect(game).toBeInstanceOf(Wrapped);
    expect(game).toBeInstanceOf(FakeAudioContext);
    expect(webkit).toBeInstanceOf(WebkitContext);
    expect(game.destination).toBe(game.gains[0]);
    expect(webkit.destination).toBe(webkit.gains[0]);
  } finally {
    capture.dispose();
  }
  expect(page.AudioContext).toBe(FakeAudioContext);
  expect(page.webkitAudioContext).toBe(WebkitContext);
  expect(game.closes).toBe(1);
  expect(webkit.closes).toBe(1);
});

it('retains user activation gating for game-requested resume', async () => {
  const page = fakePage();
  const capture = capturePrebuiltAudio(page);
  const context = new page.AudioContext();
  try {
    capture.setVolume(settings);
    capture.setPaused(false);
    let settled = false;
    const resumed = context.resume().then(() => (settled = true));
    await Promise.resolve();
    page.dispatchEvent(new Event('pointerdown'));
    expect(context.resumes).toBe(0);
    expect(context.gains[0]!.gain.value).toBe(0);
    expect(settled).toBe(false);
    page.navigator.userActivation.isActive = true;
    page.dispatchEvent(new Event('pointerdown'));
    await resumed;
    expect(context.resumes).toBe(1);
    expect(context.gains[0]!.gain.value).toBe(0.4);
  } finally {
    capture.dispose();
  }
});

it.each([
  { press: 'keydown', on: 'keys' },
  { press: 'keyup', on: 'keys' },
  { press: 'touchstart', on: 'canvas' },
  { press: 'touchend', on: 'canvas' },
  { press: 'mousedown', on: 'canvas' },
] as const)('asks the browser for sound when the host passes on a $press', ({ press, on }) => {
  const page = fakePage();
  const targets = { keys: document.createElement('div'), canvas: document.createElement('canvas') };
  const capture = capturePrebuiltAudio(page, [targets.keys, targets.canvas]);
  const context = new page.AudioContext();
  try {
    capture.setVolume(settings);
    capture.setPaused(false);
    targets.canvas.dispatchEvent(new Event('touchmove'));
    page.dispatchEvent(new Event(press));
    expect(context.resumes).toBe(0);
    targets[on].dispatchEvent(new Event(press));
    expect(context.resumes).toBe(1);
    context.dispatchEvent(new Event('statechange'));
    expect(context.gains[0]!.gain.value).toBe(0.4);
  } finally {
    capture.dispose();
  }
});

it('does not replace constructors or destinations changed by another owner', () => {
  class OtherContext extends FakeAudioContext {}
  const page = fakePage();
  const capture = capturePrebuiltAudio(page);
  const context = new page.AudioContext();
  const destination = new FakeNode();
  Object.defineProperty(context, 'destination', { configurable: true, value: destination });
  page.AudioContext = OtherContext;
  capture.dispose();
  expect(page.AudioContext).toBe(OtherContext);
  expect(page.webkitAudioContext).toBe(FakeAudioContext);
  expect(context.destination).toBe(destination);
  expect(context.closes).toBe(1);
});

it('restores the first constructor if wrapping a later alias fails', () => {
  const page = fakePage();
  Object.defineProperty(page, 'webkitAudioContext', {
    configurable: false,
    writable: false,
    value: FakeAudioContext,
  });
  const original = Object.getOwnPropertyDescriptor(page, 'AudioContext');
  expect(() => capturePrebuiltAudio(page)).toThrow();
  expect(Object.getOwnPropertyDescriptor(page, 'AudioContext')).toEqual(original);
  const context = new page.AudioContext();
  expect(context.gains).toEqual([]);
});

it('closes a newly created context that cannot expose the controlled destination', () => {
  class FrozenContext extends FakeAudioContext {
    static readonly instances: FrozenContext[] = [];
    constructor() {
      super();
      FrozenContext.instances.push(this);
      Object.preventExtensions(this);
    }
  }
  const page = fakePage();
  page.AudioContext = FrozenContext;
  const capture = capturePrebuiltAudio(page);
  try {
    expect(() => new page.AudioContext()).toThrow();
    expect(FrozenContext.instances[0]!.closes).toBe(1);
    expect(FrozenContext.instances[0]!.gains).toEqual([]);
  } finally {
    capture.dispose();
  }
});
