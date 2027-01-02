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
  const { resume, suspend } = context;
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
    expect(suspend).toHaveBeenCalledOnce();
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
  const { suspend } = context;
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
    expect(suspend).toHaveBeenCalledTimes(2);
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

/** A context as a browser hands it to a frame: whether it may start is the browser's decision. */
class HeldContext extends EventTarget {
  state: AudioContextState = 'suspended';
  destination = {};
  master = { gain: { value: -1 }, connect() {}, disconnect() {} };
  constructor(public allowed: boolean) {
    super();
  }
  createGain() {
    return this.master;
  }
  resume = vi.fn(() => (this.allowed ? this.become('running') : new Promise<void>(() => undefined)));
  suspend = vi.fn(() => this.become('suspended'));
  close = vi.fn(() => this.become('closed'));
  private async become(state: AudioContextState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

function heldSound(allowed: boolean) {
  const activation = { isActive: false };
  vi.stubGlobal('navigator', { userActivation: activation });
  const context = new HeldContext(allowed);
  const native = { resume: context.resume, suspend: context.suspend };
  const audio = createAudioContextController(window);
  audio.setVolume({ mute: false, volume: 0.4, textScale: 1, reduceMotion: false });
  audio.setPaused(false);
  const end = () => {
    audio.dispose();
    vi.unstubAllGlobals();
  };
  return { activation, context, native, audio, end, volume: () => context.master.gain.value };
}

it('starts held-back sound on a press the host passes on, when the browser allows it', async () => {
  const { context, native, audio, end, volume } = heldSound(true);
  try {
    audio.hostPress();
    audio.register(context as unknown as AudioContext);
    expect(native.resume).not.toHaveBeenCalled();
    expect(volume()).toBe(0);
    audio.hostPress();
    await Promise.resolve();
    expect(context.state).toBe('running');
    expect(volume()).toBe(0.4);
    audio.hostPress();
    expect(native.resume).toHaveBeenCalledOnce();
  } finally {
    end();
  }
});

it('stays silent when the browser refuses a host press, until the player acts in the frame', async () => {
  const { activation, context, audio, end, volume } = heldSound(false);
  try {
    audio.register(context as unknown as AudioContext);
    audio.hostPress();
    audio.hostPress();
    await Promise.resolve();
    expect(context.state).toBe('suspended');
    expect(volume()).toBe(0);
    context.allowed = true;
    activation.isActive = true;
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    expect(context.state).toBe('running');
    expect(volume()).toBe(0.4);
  } finally {
    end();
  }
});

it.each(['suspended', 'interrupted'])(
  'brings back sound that was %s without a pause on a host press',
  async (state) => {
    const { context, native, audio, end, volume } = heldSound(true);
    try {
      audio.register(context as unknown as AudioContext);
      audio.hostPress();
      await Promise.resolve();
      Object.assign(context, { state });
      context.dispatchEvent(new Event('statechange'));
      native.resume.mockRejectedValueOnce(new DOMException('In a call', 'NotAllowedError'));
      audio.hostPress();
      await Promise.resolve();
      expect(context.state).toBe(state);
      audio.hostPress();
      await Promise.resolve();
      expect(context.state).toBe('running');
      expect(volume()).toBe(0.4);
      expect(native.resume).toHaveBeenCalledTimes(3);
    } finally {
      end();
    }
  },
);

it('leaves sound that the game suspended to the game and to a press in the frame', async () => {
  const { activation, context, native, audio, end } = heldSound(true);
  const interrupt = () => {
    Object.assign(context, { state: 'interrupted' });
    context.dispatchEvent(new Event('statechange'));
  };
  const press = async () => {
    audio.hostPress();
    await Promise.resolve();
    return context.state;
  };
  try {
    audio.register(context as unknown as AudioContext);
    expect(await press()).toBe('running');
    await context.suspend();
    expect(await press()).toBe('suspended');
    await context.resume();
    expect(context.state).toBe('running');
    interrupt();
    expect(await press()).toBe('running');

    await context.suspend();
    activation.isActive = true;
    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    expect(context.state).toBe('running');
    interrupt();
    expect(await press()).toBe('running');
  } finally {
    end();
  }
  expect(context.suspend).toBe(native.suspend);
});

it('leaves a muted game silent when a host press starts its sound', async () => {
  const { context, audio, end, volume } = heldSound(true);
  try {
    audio.setVolume({ mute: true, volume: 0.4, textScale: 1, reduceMotion: false });
    audio.register(context as unknown as AudioContext);
    audio.hostPress();
    await Promise.resolve();
    expect(volume()).toBe(0);
    audio.setVolume({ mute: false, volume: 0.4, textScale: 1, reduceMotion: false });
    expect(volume()).toBe(0.4);
  } finally {
    end();
  }
});

it('never starts sound for a host press while the host has the game paused', async () => {
  const { context, native, audio, end, volume } = heldSound(true);
  try {
    audio.register(context as unknown as AudioContext);
    audio.setPaused(true);
    audio.hostPress();
    await Promise.resolve();
    expect(native.resume).not.toHaveBeenCalled();
    audio.setPaused(false);
    expect(context.state).toBe('suspended');
    /* The host pauses while the browser is still starting the sound. */
    let start = () => {};
    native.resume.mockImplementationOnce(
      () =>
        new Promise<void>(
          (resolve) =>
            (start = () => {
              context.dispatchEvent(new Event('statechange'));
              resolve();
            }),
        ),
    );
    audio.hostPress();
    audio.setPaused(true);
    context.state = 'running';
    start();
    expect(context.state).toBe('suspended');
    expect(volume()).toBe(0);
    audio.setPaused(false);
    await Promise.resolve();
    expect(context.state).toBe('running');
  } finally {
    end();
  }
});
