import type { PlayerSettings } from '@ogm/contracts';

type Instance = { context: AudioContext; master: GainNode; running: boolean };
const MAX_CONTEXTS = 8;

function listenForUnlock(page: Window, signal: AbortSignal, unlock: (event?: Event) => void): void {
  const options = { signal, capture: true };
  page.addEventListener('pointerdown', unlock, options);
  page.addEventListener('touchend', unlock, options);
  page.addEventListener('keydown', unlock, options);
}

export function createJsLoopAudio(
  page: Window,
  makeContext = (options?: AudioContextOptions) => new AudioContext(options),
) {
  const contexts = new Map<AudioContext, Instance>();
  const listeners = new AbortController();
  let unlocked = false;
  let paused = true;
  let volume = 0;
  let muted = true;
  let disposed = false;

  function apply(instance: Instance): void {
    const { context, master } = instance;
    if (context.state === 'closed') {
      contexts.delete(context);
      return;
    }
    // The injected games-host mirror uses the app's user-activated AudioContext.
    const mirrored = Reflect.get(page, '__ogmAudioOutput') === true;
    const running = (unlocked || mirrored) && !paused;
    master.gain.value = running && !muted ? volume : 0;
    if (instance.running === running) return;
    instance.running = running;
    const action = running ? context.resume() : context.suspend();
    void action.catch(() => {
      // A later trusted gesture retries a browser-blocked resume.
      if (running && context.state !== 'running') instance.running = false;
    });
  }

  function unlock(event?: Event): void {
    const activation = page.navigator.userActivation;
    if (disposed || !(activation ? activation.isActive : event?.isTrusted)) return;
    unlocked = true;
    for (const instance of contexts.values()) {
      if (instance.context.state !== 'running') instance.running = false;
      apply(instance);
    }
  }

  listenForUnlock(page, listeners.signal, unlock);

  function registered(context: AudioContext): Instance {
    const instance = contexts.get(context);
    if (!instance) throw new Error('JS-loop audio context must be constructed through the staged profile');
    return instance;
  }

  return {
    context(options?: AudioContextOptions): AudioContext {
      if (disposed) throw new Error('JS-loop audio is disposed');
      for (const context of contexts.keys()) {
        if (context.state === 'closed') contexts.delete(context);
      }
      if (contexts.size >= MAX_CONTEXTS) throw new RangeError('JS-loop audio context budget exceeded');
      const context = makeContext(options);
      const master = context.createGain();
      master.gain.value = 0;
      master.connect(context.destination);
      const instance = { context, master, running: context.state === 'running' };
      contexts.set(context, instance);
      apply(instance);
      return context;
    },
    destination(context: AudioContext): GainNode {
      return registered(context).master;
    },
    resume(context: AudioContext): Promise<void> {
      const instance = registered(context);
      unlock();
      apply(instance);
      return Promise.resolve();
    },
    setPaused(value: boolean) {
      if (disposed) return;
      paused = value;
      for (const instance of contexts.values()) apply(instance);
    },
    setVolume(settings: PlayerSettings) {
      if (disposed) return;
      muted = settings.mute;
      volume = Number.isFinite(settings.volume) ? Math.min(1, Math.max(0, settings.volume)) : 0;
      for (const instance of contexts.values()) apply(instance);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.abort();
      for (const { context, master } of contexts.values()) {
        master.gain.value = 0;
        master.disconnect();
        if (context.state !== 'closed') void context.close().catch(() => undefined);
      }
      contexts.clear();
    },
  };
}
