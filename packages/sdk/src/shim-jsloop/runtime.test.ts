import type { ActionFrame, GameManifest, SaveData } from '@ogm/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ShimHostV1 } from '../shim-core/index.js';
import { KeyboardInput } from '../input/keyboard.js';
import { createAudioContextController as createJsLoopAudio } from '../shim-core/web/audio-context.js';
import { alternateKeyCode, createKeyInput as createJsLoopInput } from '../shim-core/web/keys.js';
import type { createJsLoopClock } from './clock.js';
import { configureJsLoopManifest, jsLoopConfigSchema, type JsLoopConfigV1 } from './config.js';
import { JSLOOP_BRIDGE_KEY, launchJsLoop } from './runtime.js';
const signalStorage = {
  keys: ['signal.setting'],
  saveSchemaVersion: 1,
  compatibility: {
    upstream: 'fixture',
    engine: 'javascript',
    game: 'signal',
    mods: [],
    shim: 'jsloop-v1',
    format: 'settings',
    namespace: 'signal',
  },
};

const viewport = {
  w: 390,
  h: 844,
  dpr: 2,
  orientation: 'portrait' as const,
  safe: { top: 24, left: 8, right: 8, bottom: 28 },
};
const settings = { mute: false, volume: 0.35, textScale: 1, reduceMotion: false };
const bindings = [{ action: 'left', code: 'ArrowLeft', key: 'ArrowLeft' }];
const config = {
  version: 1,
  sourceRevision: '1'.repeat(40),
  entry: 'game.js',
  viewport: { width: 480, height: 270, canvases: ['field', 'hud'] },
  bindings,
} satisfies JsLoopConfigV1;

function hostFixture(restore?: ShimHostV1['startupRestore']) {
  const stopInput = vi.fn();
  const stopSettings = vi.fn();
  const stopViewport = vi.fn();
  const host = {
    capabilities: new Set<string>(),
    viewport: { current: () => viewport, onChange: vi.fn(() => stopViewport) },
    settings: {
      onChange: (callback: (value: typeof settings) => void) => {
        callback(settings);
        return stopSettings;
      },
    },
    onInput: vi.fn(() => stopInput),
    ready: vi.fn(),
    loadProgress: vi.fn(),
    ...(restore ? { startupRestore: restore } : {}),
  } satisfies ShimHostV1;
  return { host, stopInput, stopSettings, stopViewport };
}

function fixtureStorage() {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => {
      entries.delete(key);
    },
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    },
  } satisfies Storage;
}

function getBridge() {
  return Reflect.get(window, Symbol.for(JSLOOP_BRIDGE_KEY)) as {
    storage: Storage;
    clock: ReturnType<typeof createJsLoopClock>;
    afterDraw<T>(draw: () => T): T;
  };
}

beforeEach(() => {
  document.body.innerHTML =
    '<canvas id="field" width="480" height="270"></canvas><canvas id="hud" width="480" height="270"></canvas>';
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => {
  Reflect.deleteProperty(window, Symbol.for(JSLOOP_BRIDGE_KEY));
  vi.restoreAllMocks();
});

describe('JS-loop runtime', () => {
  it('accepts Safari keypad-arrow bindings and rejects duplicate normalized arrows', () => {
    const keypad = { action: 'up', code: 'Numpad8', key: 'ArrowUp' };
    expect(jsLoopConfigSchema.safeParse({ ...config, bindings: [keypad] }).success).toBe(true);
    expect(
      jsLoopConfigSchema.safeParse({
        ...config,
        bindings: [keypad, { action: 'other', code: 'ArrowUp', key: 'ArrowUp' }],
      }).success,
    ).toBe(false);
  });

  it.each([
    ['ArrowUp', 'Numpad8'],
    ['Numpad8', 'ArrowUp'],
  ])('routes host key %s with physical code %s to a synthetic arrow', (configuredCode, physicalCode) => {
    const binding = { action: 'up', code: configuredCode, key: 'ArrowUp' };
    const manifest = configureJsLoopManifest({ inputs: { actions: {} } } as GameManifest, {
      ...config,
      bindings: [binding],
    });
    const input = createJsLoopInput([binding], { now: () => 0 }, window);
    const received: string[] = [];
    input.addKeyListener('keydown', (event) => received.push(`${event.type}:${(event as KeyboardEvent).code}`));
    input.addKeyListener('keyup', (event) => received.push(`${event.type}:${(event as KeyboardEvent).code}`));
    input.setPaused(false);
    const canvas = document.createElement('canvas');
    const keyboard = new KeyboardInput(
      canvas,
      manifest.controlBindings!,
      (actions) => input.dispatch({ playerIndex: 0, tick: 1, source: 'keyboard', actions }),
      () => undefined,
      undefined,
      false,
      alternateKeyCode,
    );
    try {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { code: physicalCode }));
      canvas.dispatchEvent(new KeyboardEvent('keyup', { code: physicalCode }));
      expect(received).toEqual(['keydown:ArrowUp', 'keyup:ArrowUp']);
    } finally {
      keyboard.dispose();
      input.dispose();
    }
  });
});

describe('JS-loop runtime', () => {
  it('runs a timer awaited by module startup once the host resumes without reporting ready early', async () => {
    let frame!: FrameRequestCallback;
    const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const { host } = hostFixture();
    const game = launchJsLoop(config, host, {
      startPaused: true,
      async loadEntry() {
        const { clock, afterDraw } = getBridge();
        afterDraw(() => undefined);
        await new Promise<void>((resolve) => clock.setTimeout(() => resolve(), 0));
      },
    });
    try {
      expect(request).not.toHaveBeenCalled();
      game.setPaused(false);
      expect(request).toHaveBeenCalledTimes(1);
      frame(performance.now());
      expect(host.ready).not.toHaveBeenCalled();
      await game.loaded;
      expect(host.ready).toHaveBeenCalledTimes(1);
    } finally {
      game.dispose();
    }
  });

  it('seeds the selected per-frame storage before evaluating entry and reports ready only after a successful draw', async () => {
    let restore!: (save: SaveData<unknown>) => void;
    const pending = new Promise<SaveData<unknown>>((finish) => {
      restore = finish;
    });
    const { host, stopSettings, stopInput, stopViewport } = hostFixture({ kind: 'pending', wait: () => pending });
    const events: string[] = [];
    const stopStorage = vi.fn();
    const draw = () => {
      events.push('first real draw');
      return true;
    };
    const prepared = vi.fn(async (_keys: readonly string[], save?: SaveData<unknown>) => {
      const storage = fixtureStorage();
      storage.setItem('signal.setting', String(save?.data));
      events.push('storage seeded');
      return { storage, dispose: stopStorage };
    });
    const loadEntry = vi.fn(async () => {
      events.push(`engine sees ${getBridge().storage.getItem('signal.setting')}`);
      expect(getBridge().afterDraw(draw)).toBe(true);
    });
    const first = launchJsLoop({ ...config, storage: signalStorage }, host, {
      prepareStorage: prepared,
      startPaused: true,
      loadEntry,
    });
    expect(host.ready).not.toHaveBeenCalled();
    expect(loadEntry).not.toHaveBeenCalled();
    restore({ saveSchemaVersion: 1, data: 'A' });
    await first.loaded;
    expect(events).toEqual(['storage seeded', 'engine sees A', 'first real draw']);
    expect(host.ready).not.toHaveBeenCalled();
    first.setPaused(false);
    expect(host.ready).toHaveBeenCalledTimes(1);
    first.dispose();
    first.dispose();
    for (const stop of [stopSettings, stopInput, stopViewport, stopStorage]) expect(stop).toHaveBeenCalledTimes(1);
    const second = launchJsLoop({ ...config, storage: signalStorage }, hostFixture().host, {
      prepareStorage: async () => ({ storage: fixtureStorage(), dispose: () => undefined }),
      loadEntry: async () => {
        expect(getBridge().storage.getItem('signal.setting')).toBeNull();
      },
    });
    await second.loaded;
    second.dispose();
  });
});

describe('JS-loop runtime', () => {
  it('holds on a failed restore/provider and disposes a provider arriving after teardown', async () => {
    const { host } = hostFixture({
      kind: 'pending',
      wait: () => Promise.reject(new DOMException('held', 'TimeoutError')),
    });
    const entry = vi.fn();
    const failed = launchJsLoop(config, host, { loadEntry: entry });
    await expect(failed.loaded).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(host.ready).not.toHaveBeenCalled();
    expect(entry).not.toHaveBeenCalled();
    const missing = launchJsLoop({ ...config, storage: signalStorage }, hostFixture().host, { loadEntry: entry });
    await expect(missing.loaded).rejects.toThrow('requires the per-frame storage provider');
    const dispose = vi.fn();
    const pending = launchJsLoop({ ...config, storage: signalStorage }, hostFixture().host, {
      prepareStorage: async () => ({ storage: fixtureStorage(), dispose }),
      loadEntry: entry,
    });
    pending.dispose();
    await pending.loaded;
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(entry).not.toHaveBeenCalled();
  });

  it('keeps a retired import from picking up a different game frame bridge', async () => {
    let finish!: () => void;
    const untilImport = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const first = launchJsLoop(config, hostFixture().host, { loadEntry: () => untilImport });
    first.dispose();
    expect(() => launchJsLoop(config, hostFixture().host)).toThrow('already attached');
    finish();
    await first.loaded;
    const replacement = launchJsLoop(config, hostFixture().host, { loadEntry: async () => undefined });
    await replacement.loaded;
    replacement.dispose();
  });

  it('releases the private key once per host edge and suppresses a held key through pause', () => {
    const input = createJsLoopInput(bindings, { now: () => 46 }, window);
    const received: Array<[string, string, number]> = [];
    const receive: EventListener = (event) =>
      received.push([event.type, (event as KeyboardEvent).code, event.timeStamp]);
    input.addKeyListener('keydown', receive);
    input.addKeyListener('keyup', receive);
    input.setPaused(false);
    const edge = (actions: ActionFrame['actions'], extra = {}) =>
      input.dispatch({ playerIndex: 0, tick: 1, source: 'gamepad', actions, ...extra });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft' }));
    edge({ left: true }, { playerIndex: 1 });
    expect(received).toEqual([]);
    edge({ left: true });
    edge({ left: true });
    input.setPaused(true);
    edge({ left: true });
    input.setPaused(false);
    edge({ left: true });
    expect(received.map(([kind]) => kind)).toEqual(['keydown', 'keyup']);
    edge({});
    edge({ left: true });
    edge({ left: true }, { cancelPending: true });
    input.dispose();
    expect(received).toEqual([
      ['keydown', 'ArrowLeft', 46],
      ['keyup', 'ArrowLeft', 46],
      ['keydown', 'ArrowLeft', 46],
      ['keyup', 'ArrowLeft', 46],
    ]);
    expect(input.getGamepads()).toEqual([]);
  });
});

describe('JS-loop runtime', () => {
  it('asks for held-back sound on a press and a release the host passes on', async () => {
    const resume = vi.fn(() => new Promise<void>(() => undefined));
    const context = Object.assign(new EventTarget(), {
      state: 'suspended' as AudioContextState,
      destination: {},
      createGain: () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }),
      resume,
      suspend: async () => undefined,
      close: async () => undefined,
    });
    const { host } = hostFixture();
    const game = launchJsLoop(config, host, { loadEntry: async () => undefined });
    await game.loaded;
    game.setPaused(false);
    const bridge = getBridge() as unknown as { audio: ReturnType<typeof createJsLoopAudio> };
    bridge.audio.register(context as unknown as AudioContext);
    const send = vi.mocked(host.onInput as (handler: (frame: unknown) => void) => () => void).mock.calls[0]![0];

    send({ playerIndex: 0, actions: {} });
    expect(resume).not.toHaveBeenCalled();
    send({ playerIndex: 0, actions: { left: true } });
    send({ playerIndex: 0, actions: {} });
    expect(resume).toHaveBeenCalledTimes(2);
    game.dispose();
  });

  it('keeps audio at zero until user activation and follows host volume, mute and pause', async () => {
    const activation = { isActive: false };
    vi.stubGlobal('navigator', { userActivation: activation });
    const gain = { gain: { value: -1 }, connect: vi.fn(), disconnect: vi.fn() } as unknown as GainNode;
    let status: AudioContextState = 'suspended';
    const suspend = vi.fn(async () => {
      status = 'suspended';
    });
    const context = {
      get state() {
        return status;
      },
      createGain: () => gain,
      destination: {},
      resume: vi.fn(async () => {
        status = 'running';
      }),
      suspend,
      close: vi.fn(async () => {
        status = 'closed';
      }),
    };
    const resume = context.resume;
    const audio = createJsLoopAudio(window, () => context as unknown as AudioContext);
    try {
      const opened = audio.context();
      audio.setVolume(settings);
      audio.setPaused(false);
      await audio.resume(opened);
      expect(resume).not.toHaveBeenCalled();
      expect(gain.gain.value).toBe(0);
      activation.isActive = true;
      await audio.resume(opened);
      expect(resume).toHaveBeenCalledTimes(1);
      expect(audio.destination(opened)).toBe(gain);
      expect(gain.gain.value).toBe(0.35);
      audio.setVolume({ ...settings, mute: true });
      expect(gain.gain.value).toBe(0);
      audio.setVolume(settings);
      audio.setPaused(true);
      expect(gain.gain.value).toBe(0);
      expect(suspend).toHaveBeenCalledTimes(1);
      audio.setPaused(false);
      expect(resume).toHaveBeenCalledTimes(2);
      expect(gain.gain.value).toBe(0.35);
    } finally {
      audio.dispose();
      vi.unstubAllGlobals();
    }
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(gain.gain.value).toBe(0);
  });
});
