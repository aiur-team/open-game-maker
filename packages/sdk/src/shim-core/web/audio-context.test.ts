import { expect, it, vi } from 'vitest';

import { createAudioContextController } from './audio-context.js';

it('controls a game-owned context registered after construction', () => {
  const activation = { isActive: true };
  vi.stubGlobal('navigator', { userActivation: activation });
  const gain = { gain: { value: -1 }, connect: vi.fn(), disconnect: vi.fn() };
  let state: AudioContextState = 'suspended';
  const context = {
    get state() {
      return state;
    },
    destination: {},
    createGain: () => gain,
    resume: vi.fn(async () => {
      state = 'running';
    }),
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  } as unknown as AudioContext;
  const resume = context.resume;
  const audio = createAudioContextController(window);
  try {
    expect(audio.register(context)).toBe(context);
    expect(audio.destination(context)).toBe(gain);
    expect(audio.register(context)).toBe(context);
    expect(gain.connect).toHaveBeenCalledOnce();
    expect(gain.connect).toHaveBeenCalledWith(context.destination);
    expect(gain.gain.value).toBe(0);
    audio.setVolume({ mute: false, volume: 0.4, textScale: 1, reduceMotion: false });
    audio.setPaused(false);
    void audio.resume(context);
    expect(resume).toHaveBeenCalledOnce();
    expect(gain.gain.value).toBe(0.4);
    audio.setPaused(true);
    expect(context.suspend).toHaveBeenCalledOnce();
    expect(gain.gain.value).toBe(0);
  } finally {
    audio.dispose();
    vi.unstubAllGlobals();
  }
  expect(context.close).toHaveBeenCalledOnce();
  expect(gain.disconnect).toHaveBeenCalledOnce();
});

it('rejects a closed game context before creating a master gain', () => {
  const context = { state: 'closed', createGain: vi.fn() } as unknown as AudioContext;
  const audio = createAudioContextController(window);
  try {
    expect(() => audio.register(context)).toThrow(/closed/u);
    expect(context.createGain).not.toHaveBeenCalled();
  } finally {
    audio.dispose();
  }
});

it('keeps a game-owned context suspended when the game requests resume during host pause', async () => {
  const activation = { isActive: true };
  vi.stubGlobal('navigator', { userActivation: activation });
  let state: AudioContextState = 'suspended';
  const resume = vi.fn(async () => {
    state = 'running';
  });
  const context = {
    get state() {
      return state;
    },
    destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    resume,
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  } as unknown as AudioContext;
  const audio = createAudioContextController(window);
  try {
    audio.register(context);
    audio.setPaused(false);
    await context.resume();
    expect(state).toBe('running');
    audio.setPaused(true);
    let settled = false;
    const pausedResume = context.resume().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(state).toBe('suspended');
    expect(resume).toHaveBeenCalledOnce();
    audio.setPaused(false);
    await pausedResume;
    expect(state).toBe('running');
    activation.isActive = false;
    await context.suspend();
    await context.resume();
    expect(state).toBe('running');
  } finally {
    audio.dispose();
    vi.unstubAllGlobals();
  }
  expect(context.resume).toBe(resume);
});

it('suspends again if an earlier resume finishes after the host pauses', async () => {
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  let state: AudioContextState = 'suspended';
  let finishResume = () => {};
  const context = {
    get state() {
      return state;
    },
    destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    resume: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishResume = () => {
            state = 'running';
            resolve();
          };
        }),
    ),
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  } as unknown as AudioContext;
  const audio = createAudioContextController(window);
  let requested: Promise<void> | undefined;
  try {
    audio.register(context);
    audio.setPaused(false);
    requested = context.resume();
    void requested.catch(() => undefined);
    audio.setPaused(true);
    finishResume();
    await Promise.resolve();
    expect(state).toBe('suspended');
    expect(context.suspend).toHaveBeenCalledTimes(2);
  } finally {
    audio.dispose();
    await requested?.catch(() => undefined);
    vi.unstubAllGlobals();
  }
});

it('waits for native completion when a game awaits resume', async () => {
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  let finish!: () => void;
  let state: AudioContextState = 'suspended';
  const context = {
    get state() {
      return state;
    },
    destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    resume: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            state = 'running';
            resolve();
          };
        }),
    ),
    suspend: vi.fn(async () => {
      state = 'suspended';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
  } as unknown as AudioContext;
  const audio = createAudioContextController(window);
  try {
    audio.register(context);
    audio.setPaused(false);
    let settled = false;
    const requested = context.resume().then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await requested;
    expect(state).toBe('running');
  } finally {
    audio.dispose();
    vi.unstubAllGlobals();
  }
});

it('forwards a native resume rejection to the game', async () => {
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  const failure = new Error('resume failed');
  const context = {
    state: 'suspended',
    destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    resume: vi.fn(() => Promise.reject(failure)),
    suspend: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  } as unknown as AudioContext;
  const audio = createAudioContextController(window);
  try {
    audio.register(context);
    audio.setPaused(false);
    await expect(context.resume()).rejects.toBe(failure);
  } finally {
    audio.dispose();
    vi.unstubAllGlobals();
  }
});

it('rejects a gated resume if the game closes its context before host resume', async () => {
  class GameContext extends EventTarget {
    state: AudioContextState = 'suspended';
    destination = {};
    createGain() {
      return { gain: { value: 0 }, connect() {}, disconnect() {} };
    }
    async resume() {
      this.state = 'running';
    }
    async suspend() {
      this.state = 'suspended';
    }
    async close() {
      this.state = 'closed';
      this.dispatchEvent(new Event('statechange'));
    }
  }
  const context = new GameContext() as unknown as AudioContext;
  const audio = createAudioContextController(window);
  let failure: unknown;
  try {
    audio.register(context);
    void context.resume().catch((error: unknown) => {
      failure = error;
    });
    await context.close();
    await Promise.resolve();
    expect(failure).toMatchObject({ name: 'InvalidStateError' });
  } finally {
    audio.dispose();
  }
});

it('settles resume when the host audio mirror reports running after its promise resolves', async () => {
  class MirroredContext extends EventTarget {
    state: AudioContextState = 'suspended';
    destination = {};
    createGain() {
      return { gain: { value: 0 }, connect() {}, disconnect() {} };
    }
    async resume() {}
    async suspend() {
      this.state = 'suspended';
    }
    async close() {
      this.state = 'closed';
    }
  }
  const context = new MirroredContext();
  Reflect.set(window, '__ogmAudioOutput', true);
  const audio = createAudioContextController(window);
  let settled = false;
  try {
    const registered = audio.register(context as unknown as AudioContext);
    audio.setPaused(false);
    void registered.resume().then(
      () => {
        settled = true;
      },
      () => undefined,
    );
    await Promise.resolve();
    expect(settled).toBe(false);
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    await Promise.resolve();
    expect(settled).toBe(true);
  } finally {
    audio.dispose();
    Reflect.deleteProperty(window, '__ogmAudioOutput');
  }
});
