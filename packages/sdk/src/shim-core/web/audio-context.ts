import type { PlayerSettings } from '@ogm/contracts';

type Instance = {
  context: AudioContext;
  master: GainNode;
  running: boolean;
  resume: () => Promise<void>;
  suspend: () => Promise<void>;
  /** The game stopped this sound itself, so a press the host passed on must not start it. */
  suspendedByGame: boolean;
  restoreMethods: () => void;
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

/** Put `value` in place of a context's own method, and return how to put the method back. */
function replaceMethod(context: AudioContext, name: 'resume' | 'suspend', value: () => Promise<void>): () => void {
  const original = Object.getOwnPropertyDescriptor(context, name);
  Object.defineProperty(context, name, { configurable: true, writable: true, value });
  return () => {
    if (context[name] !== value) return;
    if (original) Object.defineProperty(context, name, original);
    else Reflect.deleteProperty(context, name);
  };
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
      instance.restoreMethods();
      this.contexts.delete(context);
      rejectWaiters(instance, closedError());
      return;
    }
    const mirrored = Reflect.get(this.page, '__ogmAudioOutput') === true;
    const running = (this.unlocked || mirrored) && !this.paused;
    master.gain.value = running && !this.muted ? this.volume : 0;
    if (instance.running === running) return;
    instance.running = running;
    if (running) instance.suspendedByGame = false;
    const action = running ? instance.resume() : instance.suspend();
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
   * Sound that the game suspended stays as it is.
   */
  readonly hostPress = (): void => {
    if (this.paused || this.disposed) return;
    for (const instance of this.contexts.values()) {
      const { context, resume } = instance;
      if (context.state === 'running' || context.state === 'closed') continue;
      if (this.unlocked && instance.suspendedByGame) continue;
      instance.suspendedByGame = false;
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
    const resume = context.resume.bind(context);
    const nativeSuspend = context.suspend;
    const suspend = () => nativeSuspend.call(context);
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
    const restores: (() => void)[] = [];
    const restoreMethods = () => {
      context.removeEventListener?.('statechange', onStateChange);
      for (const restore of restores) restore();
    };
    try {
      restores.push(replaceMethod(context, 'resume', () => this.gameResume(context)));
      restores.push(
        replaceMethod(context, 'suspend', () => {
          if (instance) instance.suspendedByGame = true;
          return suspend();
        }),
      );
      master.connect(context.destination);
      instance = {
        context,
        master,
        resume,
        suspend,
        suspendedByGame: false,
        restoreMethods,
        running: context.state === 'running',
        pendingResumes: 0,
        waiters: new Set(),
      };
      this.contexts.set(context, instance);
      context.addEventListener?.('statechange', onStateChange);
      this.apply(instance);
    } catch (error) {
      this.contexts.delete(context);
      restoreMethods();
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
    instance.suspendedByGame = false;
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
      const { context, master, restoreMethods } = instance;
      master.gain.value = 0;
      master.disconnect();
      restoreMethods();
      rejectWaiters(instance, closedError());
      if (context.state !== 'closed') void context.close().catch(() => undefined);
    }
    this.contexts.clear();
  }
}
