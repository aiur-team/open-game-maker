import type { PlayerSettings } from '@ogm/contracts';

import { createAudioContextController } from '../shim-core/web/audio-context.js';

type AudioConstructor = typeof AudioContext;
type ConstructorRegistration = { name: string; original: PropertyDescriptor | undefined; wrapped: AudioConstructor };
type CaptureState = {
  audio: ReturnType<typeof createAudioContextController>;
  destinations: Set<() => void>;
  disposed: boolean;
};

const HOSTED_PRESSES = ['keydown', 'keyup', 'touchstart', 'touchend', 'mousedown', 'mouseup'] as const;

function runCleanup(actions: readonly (() => void)[]) {
  let first: unknown;
  let failed = false;
  for (const action of actions) {
    try {
      action();
    } catch (error) {
      if (!failed) first = error;
      failed = true;
    }
  }
  if (failed) throw first;
}

function wrapConstructor(original: AudioConstructor, state: CaptureState): AudioConstructor {
  return new Proxy(original, {
    construct(target, args, newTarget) {
      if (state.disposed) throw new Error('Prebuilt audio is disposed');
      const context = Reflect.construct(target, args, newTarget) as AudioContext;
      const previous = Object.getOwnPropertyDescriptor(context, 'destination');
      let getDestination: (() => AudioDestinationNode) | undefined;
      const restore = () => {
        context.removeEventListener('statechange', onStateChange);
        state.destinations.delete(restore);
        const current = Object.getOwnPropertyDescriptor(context, 'destination');
        if (!getDestination || current?.get !== getDestination) return;
        if (previous) Object.defineProperty(context, 'destination', previous);
        else Reflect.deleteProperty(context, 'destination');
      };
      const onStateChange = () => {
        if (context.state === 'closed') restore();
      };
      try {
        let destination = context.destination;
        getDestination = () => destination;
        Object.defineProperty(context, 'destination', {
          configurable: true,
          enumerable: previous?.enumerable ?? false,
          get: getDestination,
        });
        // Register before redirecting so the controller connects its master to the real destination.
        state.audio.register(context);
        destination = state.audio.destination(context) as unknown as AudioDestinationNode;
        context.addEventListener('statechange', onStateChange);
        state.destinations.add(restore);
        return context;
      } catch (error) {
        try {
          restore();
        } catch {
          // Retain the constructor failure while still closing the context.
        }
        try {
          void context.close().catch(() => undefined);
        } catch {
          // A failed context must not hide its original construction error.
        }
        throw error;
      }
    },
  });
}

function restoreConstructors(page: Window, constructors: ConstructorRegistration[]) {
  const actions = constructors
    .splice(0)
    .reverse()
    .map(({ name, original, wrapped }) => () => {
      const current = Object.getOwnPropertyDescriptor(page, name);
      if (!current || !('value' in current) || current.value !== wrapped) return;
      if (original) Object.defineProperty(page, name, original);
      else Reflect.deleteProperty(page, name);
    });
  runCleanup(actions);
}

/**
 * Capture contexts created by classic glue while retaining the shared host audio policy. Presses the host passes on
 * reach the `hosted` targets as synthetic events.
 */
export function capturePrebuiltAudio(
  page: Window,
  hosted: readonly EventTarget[] = [],
): {
  hostPress(): void;
  setPaused(value: boolean): void;
  setVolume(settings: PlayerSettings): void;
  dispose(): void;
} {
  const state: CaptureState = {
    audio: createAudioContextController(page),
    destinations: new Set(),
    disposed: false,
  };
  const constructors: ConstructorRegistration[] = [];
  const wrappers = new Map<AudioConstructor, AudioConstructor>();
  try {
    for (const name of ['AudioContext', 'webkitAudioContext']) {
      const original = Object.getOwnPropertyDescriptor(page, name);
      const native: unknown = Reflect.get(page, name);
      if (typeof native !== 'function') continue;
      const constructor = native as AudioConstructor;
      const wrapped = wrappers.get(constructor) ?? wrapConstructor(constructor, state);
      wrappers.set(constructor, wrapped);
      Object.defineProperty(page, name, {
        ...(original && !original.configurable
          ? original
          : { configurable: true, enumerable: original?.enumerable ?? false, writable: true }),
        value: wrapped,
      });
      constructors.push({ name, original, wrapped });
    }
  } catch (error) {
    state.disposed = true;
    try {
      runCleanup([() => restoreConstructors(page, constructors), () => state.audio.dispose()]);
    } catch {
      // Preserve the installation error after attempting every cleanup.
    }
    throw error;
  }
  const { hostPress } = state.audio;
  const pressed = (event: Event) => {
    if (!event.isTrusted) hostPress();
  };
  const listen = (method: 'addEventListener' | 'removeEventListener') => {
    for (const target of hosted) for (const type of HOSTED_PRESSES) target[method](type, pressed);
  };
  listen('addEventListener');
  return {
    hostPress,
    setPaused: state.audio.setPaused,
    setVolume: state.audio.setVolume,
    dispose() {
      if (state.disposed) return;
      state.disposed = true;
      listen('removeEventListener');
      try {
        runCleanup([() => state.audio.dispose(), ...state.destinations, () => restoreConstructors(page, constructors)]);
      } finally {
        state.destinations.clear();
      }
    },
  };
}
