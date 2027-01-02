import type { PlayerSettings } from '@ogm/contracts';

type Instance = {
  context: AudioContext;
  master: GainNode;
  running: boolean;
  resume: () => Promise<void>;
  restoreResume: () => void;
  pendingResumes: number;
  waiters: Set<{ resolve: () => void; reject: (reason: unknown) => void }>;
};
type ContextFactory = (options?: AudioContextOptions) => AudioContext;
const MAX_CONTEXTS = 8;

function rejectWaiters(instance: Instance, reason: unknown): void {
  for (const waiter of instance.waiters) waiter.reject(reason);
  instance.waiters.clear();
}

function resolveRunning(instance: Instance): void {
  if (!instance.running || instance.pendingResumes !== 0 || instance.context.state !== 'running') return;
  for (const waiter of instance.waiters) waiter.resolve();
  instance.waiters.clear();
}

function closedError(): DOMException {
  return new DOMException('Audio context is closed', 'InvalidStateError');
}

/** Control contexts made by a staged factory or registered by a wrapped game constructor. */
export function createAudioContextController(
  page: Window,
  makeContext: ContextFactory = (options) => new AudioContext(options),
) {
  return new AudioContextController(page, makeContext);
}

class AudioContextController {
  private readonly contexts = new Map<AudioContext, Instance>();
  private readonly listeners = new AbortController();
  private unlocked = false;
  private asked = false;
  private paused = true;
  private volume = 0;
  private muted = true;
  private disposed = false;

  constructor(
    private readonly page: Window,
    private readonly makeContext: ContextFactory,
  ) {
    const options = { signal: this.listeners.signal, capture: true };
    page.addEventListener('pointerdown', this.unlock, options);
    page.addEventListener('touchend', this.unlock, options);
    page.addEventListener('keydown', this.unlock, options);
  }

  private apply(instance: Instance): void {
    const { context, master } = instance;
    if (context.state === 'closed') {
      instance.restoreResume();
      this.contexts.delete(context);
      rejectWaiters(instance, closedError());
      return;
    }
    const mirrored = Reflect.get(this.page, '__ogmAudioOutput') === true;
    const running = (this.unlocked || mirrored) && !this.paused;
    master.gain.value = running && !this.muted ? this.volume : 0;
    if (instance.running === running) return;
    instance.running = running;
    const action = running ? instance.resume() : context.suspend();
    if (running) instance.pendingResumes += 1;
    void action.then(
      () => {
        if (running) instance.pendingResumes -= 1;
        if (this.contexts.get(context) !== instance) return;
        if (context.state === 'closed') {
          this.apply(instance);
          return;
        }
        if (instance.running !== running && (context.state === 'running') !== instance.running) {
          instance.running = !instance.running;
          this.apply(instance);
        }
        resolveRunning(instance);
      },
      (error: unknown) => {
        if (!running) return;
        instance.pendingResumes -= 1;
        if (this.contexts.get(context) !== instance) return;
        if (context.state !== 'running') instance.running = false;
        rejectWaiters(instance, error);
      },
    );
  }

  private readonly unlock = (event?: Event): void => {
    const activation = this.page.navigator.userActivation;
    if (this.disposed || !(activation ? activation.isActive : event?.isTrusted)) return;
    this.unlocked = true;
    for (const instance of this.contexts.values()) {
      if (instance.context.state !== 'running' && instance.pendingResumes === 0) instance.running = false;
      this.apply(instance);
    }
  };

  /**
   * A press or release the host passed on is no gesture in this frame, but the player made it on the page around it, and
   * that page lets the frame play sound. Whether that is enough is the browser's decision: ask it to start what the game
   * already has, and count the sound as unlocked only once it runs. Once unlocked, a press still brings back sound that a
   * phone call or the system stopped without a pause; iPhone calls that state `interrupted`.
   */
  readonly hostPress = (): void => {
    if (this.paused || this.disposed) return;
    for (const { context, resume } of this.contexts.values()) {
      if (context.state === 'running' || context.state === 'closed') continue;
      this.asked = true;
      void resume().catch(() => undefined);
    }
  };

  private ensureRoom(): void {
    if (this.disposed) throw new Error('JS-loop audio is disposed');
    for (const instance of this.contexts.values()) {
      if (instance.context.state !== 'closed') continue;
      this.apply(instance);
    }
    if (this.contexts.size >= MAX_CONTEXTS) throw new RangeError('JS-loop audio context budget exceeded');
  }

  private registered(context: AudioContext): Instance {
    const instance = this.contexts.get(context);
    if (!instance) throw new Error('JS-loop audio context must be constructed through the staged profile');
    return instance;
  }

  register(context: AudioContext): AudioContext {
    if (this.disposed) throw new Error('JS-loop audio is disposed');
    if (context.state === 'closed') throw new Error('Cannot register a closed audio context');
    if (this.contexts.has(context)) return context;
    this.ensureRoom();
    const master = context.createGain();
    master.gain.value = 0;
    const original = Object.getOwnPropertyDescriptor(context, 'resume');
    const resume = context.resume.bind(context);
    const gatedResume = () => this.gameResume(context);
    let instance: Instance | undefined;
    const onStateChange = () => {
      if (!instance || this.contexts.get(context) !== instance) return;
      if (context.state === 'closed') this.apply(instance);
      else if (context.state === 'running' && !instance.running) {
        if (this.asked) this.unlocked = true;
        instance.running = true;
        this.apply(instance);
      }
      resolveRunning(instance);
    };
    const restoreResume = () => {
      context.removeEventListener?.('statechange', onStateChange);
      if (context.resume !== gatedResume) return;
      if (original) Object.defineProperty(context, 'resume', original);
      else Reflect.deleteProperty(context, 'resume');
    };
    try {
      Object.defineProperty(context, 'resume', { configurable: true, writable: true, value: gatedResume });
      master.connect(context.destination);
      instance = {
        context,
        master,
        resume,
        restoreResume,
        running: context.state === 'running',
        pendingResumes: 0,
        waiters: new Set(),
      };
      this.contexts.set(context, instance);
      context.addEventListener?.('statechange', onStateChange);
      this.apply(instance);
    } catch (error) {
      this.contexts.delete(context);
      restoreResume();
      master.disconnect();
      throw error;
    }
    return context;
  }

  context(options?: AudioContextOptions): AudioContext {
    this.ensureRoom();
    return this.register(this.makeContext(options));
  }

  destination(context: AudioContext): GainNode {
    return this.registered(context).master;
  }

  resume(context: AudioContext): Promise<void> {
    const instance = this.registered(context);
    if (context.state !== 'running' && instance.pendingResumes === 0) instance.running = false;
    this.unlock();
    this.apply(instance);
    return Promise.resolve();
  }

  private gameResume(context: AudioContext): Promise<void> {
    const instance = this.registered(context);
    if (context.state === 'closed') return Promise.reject(closedError());
    void this.resume(context);
    if (instance.running && instance.pendingResumes === 0 && context.state === 'running') return Promise.resolve();
    return new Promise((resolve, reject) => instance.waiters.add({ resolve, reject }));
  }

  readonly setPaused = (value: boolean): void => {
    if (this.disposed) return;
    this.paused = value;
    for (const instance of this.contexts.values()) this.apply(instance);
  };

  readonly setVolume = (settings: PlayerSettings): void => {
    if (this.disposed) return;
    this.muted = settings.mute;
    this.volume = Number.isFinite(settings.volume) ? Math.min(1, Math.max(0, settings.volume)) : 0;
    for (const instance of this.contexts.values()) this.apply(instance);
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.abort();
    for (const instance of this.contexts.values()) {
      const { context, master, restoreResume } = instance;
      master.gain.value = 0;
      master.disconnect();
      restoreResume();
      rejectWaiters(instance, closedError());
      if (context.state !== 'closed') void context.close().catch(() => undefined);
    }
    this.contexts.clear();
  }
}
