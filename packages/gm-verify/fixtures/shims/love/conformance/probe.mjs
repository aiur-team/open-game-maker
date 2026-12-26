// SPDX-License-Identifier: CC0-1.0
// The staged, pinned glue registers this callback for each real native loop iteration.
// Leave the SDK, bridge and frame bootstrap's own animation clocks live.
export function controlEngineClock(onScheduled) {
  const frames = new Map();
  const nativeFrame = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const nativeTimeout = window.setTimeout.bind(window);
  const nativeClear = window.clearTimeout.bind(window);
  const nativeNow = performance.now.bind(performance);
  let serial = 0;
  let elapsed = 0;
  let scheduled = false;
  const schedule = (callback) => {
    if (!scheduled) onScheduled();
    scheduled = true;
    frames.set(--serial, callback);
    return serial;
  };
  window.requestAnimationFrame = (callback) =>
    callback.name === 'Browser_mainLoop_runner' ? schedule(callback) : nativeFrame(callback);
  window.cancelAnimationFrame = (id) => (id < 0 ? frames.delete(id) : nativeCancel(id));
  window.setTimeout = (callback, delay, ...args) =>
    callback?.name === 'Browser_mainLoop_runner' ? schedule(callback) : nativeTimeout(callback, delay, ...args);
  window.clearTimeout = (id) => (id < 0 ? frames.delete(id) : nativeClear(id));
  Object.defineProperty(performance, 'now', { configurable: true, value: () => nativeNow() + elapsed });
  return {
    nativeNow,
    async advance(count) {
      for (let index = 0; index < count; index++) {
        elapsed += 1000 / 60;
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(performance.now());
        await Promise.resolve();
      }
    },
  };
}

// The preset exposes FS on its existing Emscripten module. Observe the actual
// Module object without adding a test API to the production runtime or glue.
export function observeLoveModule() {
  let module;
  Object.defineProperty(window, 'Love', {
    configurable: true,
    get: () => undefined,
    set(factory) {
      Object.defineProperty(window, 'Love', {
        configurable: true,
        writable: true,
        value(options) {
          module = options;
          return factory(options);
        },
      });
    },
  });
  return () => module?.FS;
}

export function observeGameAudio() {
  const contexts = new Set();
  const wrappers = new Map();
  /* Follow the sound that started last from its source to the output: the engine scales it on the way. */
  const targets = new WeakMap();
  let sound;
  const { connect } = AudioNode.prototype;
  AudioNode.prototype.connect = function (target, ...rest) {
    targets.set(this, target);
    if (this instanceof AudioBufferSourceNode) sound = this;
    return connect.call(this, target, ...rest);
  };
  const heard = (master) => {
    let level = 1;
    for (let node = sound; node && node !== master; node = targets.get(node)) level *= node.gain?.value ?? 1;
    return level * master.gain.value;
  };
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const original = window[name];
    if (typeof original !== 'function') continue;
    if (!wrappers.has(original)) {
      wrappers.set(
        original,
        new Proxy(original, {
          construct(target, args, newTarget) {
            const context = Reflect.construct(target, args, newTarget);
            contexts.add(context);
            return context;
          },
        }),
      );
    }
    Object.defineProperty(window, name, { configurable: true, writable: true, value: wrappers.get(original) });
  }
  return () => {
    // The adapter routes each native game's destination to its own master gain.
    const routed = [...contexts].filter((context) => context.destination.gain);
    const active = routed[0];
    return {
      gain: active ? heard(active.destination) : 0,
      audioState: active?.state ?? 'closed',
      registrations: routed.length,
    };
  };
}

const isPrivateTarget = (target) => target instanceof HTMLElement && target.id.startsWith('ogm-emscripten-input-');

export function observePrivateInput() {
  const proto = EventTarget.prototype;
  const add = proto.addEventListener;
  const remove = proto.removeEventListener;
  const dispatch = proto.dispatchEvent;
  const listeners = [];
  let downs = 0;
  let held = false;
  const capture = (options) => (typeof options === 'boolean' ? options : !!options?.capture);
  function lookup(target, type, listener, options) {
    return listeners.findIndex(
      (entry) =>
        entry.target === target &&
        entry.type === type &&
        entry.listener === listener &&
        entry.capture === capture(options),
    );
  }
  proto.addEventListener = function (type, listener, options) {
    add.call(this, type, listener, options);
    if (listener && isPrivateTarget(this) && lookup(this, type, listener, options) < 0) {
      listeners.push({ target: this, type, listener, capture: capture(options) });
    }
  };
  proto.removeEventListener = function (type, listener, options) {
    remove.call(this, type, listener, options);
    const index = lookup(this, type, listener, options);
    if (index >= 0) listeners.splice(index, 1);
  };
  proto.dispatchEvent = function (event) {
    if (isPrivateTarget(this) && !event.isTrusted && event.code === 'Space') {
      if (event.type === 'keydown') {
        held = true;
        downs++;
      } else if (event.type === 'keyup') held = false;
    }
    return dispatch.call(this, event);
  };
  return () => ({ downs, held, registrations: listeners.length });
}
