/** Native-audio gate injected before game scripts for editor entry: silences output and holds the transport (suspended contexts, deferred media play) until the parent releases it. */
export const ENTRY_AUDIO_FILE = '__ogm_entry_audio_v1.js';
export const ENTRY_AUDIO = `(() => {
  let held = true;
  let level = 1;
  const gates = new Map();
  const media = new WeakMap();
  const mediaRefs = new Set();
  function eachMedia(callback) {
    for (const ref of mediaRefs) {
      const element = ref.deref();
      if (!element) { mediaRefs.delete(ref); continue; }
      const state = media.get(element);
      if (state) callback(element, state);
    }
  }
  const node = window.AudioNode && AudioNode.prototype;
  const connect = node && node.connect;
  const disconnect = node && node.disconnect;
  const isDestination = (value) => window.AudioDestinationNode && value instanceof AudioDestinationNode &&
    !(window.OfflineAudioContext && value.context instanceof OfflineAudioContext);
  const gateFor = (target) => {
    let gate = gates.get(target.context);
    if (!gate) {
      gate = target.context.createGain();
      gate.gain.value = held ? 0 : level;
      connect.call(gate, target);
      gates.set(target.context, gate);
    }
    return gate;
  };
  if (node && connect && disconnect) {
    node.connect = function(target, ...args) {
      if (!isDestination(target)) return connect.call(this, target, ...args);
      connect.call(this, gateFor(target), ...args);
      return target;
    };
    node.disconnect = function(...args) {
      if (args.length && isDestination(args[0]) && gates.has(args[0].context)) args[0] = gates.get(args[0].context);
      return disconnect.apply(this, args);
    };
  }
  // The Mini game realm guards the global after these host hooks are installed.
  const MediaElement = window.HTMLMediaElement;
  const proto = MediaElement && MediaElement.prototype;
  const mute = proto && Object.getOwnPropertyDescriptor(proto, 'muted');
  const volume = proto && Object.getOwnPropertyDescriptor(proto, 'volume');
  const play = proto && proto.play;
  const pause = proto && proto.pause;
  const pendingPlay = new Set();
  function holdPlay() {
    if (!held) return;
    pendingPlay.add(this);
    pause.call(this);
  }
  function track(element) {
    let state = media.get(element);
    if (!state && mute && volume) {
      state = { muted: mute.get.call(element), volume: volume.get.call(element), scale: held ? 0 : level, webAudio: false };
      media.set(element, state);
      mediaRefs.add(window.WeakRef ? new WeakRef(element) : { deref: () => element });
      mute.set.call(element, held || state.muted);
      volume.set.call(element, state.volume * state.scale);
      element.addEventListener('play', holdPlay);
    }
    return state;
  }
  if (proto && mute && mute.configurable && volume && volume.configurable) {
    Object.defineProperty(proto, 'muted', { ...mute,
      get() { return media.get(this)?.muted ?? mute.get.call(this); },
      set(value) { const state = track(this); if (!state) return mute.set.call(this, value); state.muted = Boolean(value); mute.set.call(this, held || state.muted); }
    });
    Object.defineProperty(proto, 'volume', { ...volume,
      get() { return media.get(this)?.volume ?? volume.get.call(this); },
      set(value) { const state = track(this); if (!state) return volume.set.call(this, value); const number = Number(value); if (!Number.isFinite(number) || number < 0 || number > 1) return volume.set.call(this, value); state.volume = number; volume.set.call(this, number * state.scale); }
    });
    proto.play = function(...args) {
      track(this);
      if (!held) return play.apply(this, args);
      pendingPlay.add(this);
      return Promise.resolve();
    };
    proto.pause = function(...args) { pendingPlay.delete(this); return pause.apply(this, args); };
    for (const name of ['src', 'srcObject', 'autoplay']) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      if (!descriptor || !descriptor.configurable || !descriptor.set) continue;
      Object.defineProperty(proto, name, { ...descriptor, set(value) { track(this); return descriptor.set.call(this, value); } });
    }
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      if (this instanceof MediaElement && /^(?:src|autoplay)$/i.test(name)) track(this);
      return setAttribute.call(this, name, value);
    };
    for (const name of ['createElement', 'createElementNS']) {
      const create = Document.prototype[name];
      Document.prototype[name] = function(...args) {
        const element = create.apply(this, args);
        if (element instanceof MediaElement) track(element);
        return element;
      };
    }
    const clone = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function(...args) {
      const result = clone.apply(this, args);
      if (result instanceof MediaElement) track(result);
      if (result.querySelectorAll) result.querySelectorAll('audio,video').forEach(track);
      return result;
    };
    if (window.Audio) {
      const AudioConstructor = window.Audio;
      window.Audio = new Proxy(AudioConstructor, {
        construct(target, args, newTarget) { const element = Reflect.construct(target, args, newTarget); track(element); return element; },
        apply(target, receiver, args) { const element = Reflect.apply(target, receiver, args); track(element); return element; }
      });
    }
  }
  const contextProto = window.AudioContext && AudioContext.prototype;
  const suspend = contextProto && contextProto.suspend;
  const resume = contextProto && contextProto.resume;
  const close = contextProto && contextProto.close;
  const pendingResume = new Set();
  /* With host-owned output the frame's contexts never play; the host holds the mirror's port instead. The mirror script
     runs after this one and may be switched off server-side, so check that it actually installed, not the URL. */
  const mirrored = () => window.__ogmAudioOutput === true;
  if (contextProto && suspend && resume && close) {
    const Context = window.AudioContext;
    const hold = (context) => {
      if (!held || mirrored()) return context;
      pendingResume.add(context);
      suspend.call(context).catch(() => {});
      return context;
    };
    window.AudioContext = new Proxy(Context, {
      construct(target, args, newTarget) { return hold(Reflect.construct(target, args, newTarget)); }
    });
    if (window.webkitAudioContext === Context) window.webkitAudioContext = window.AudioContext;
    contextProto.resume = function(...args) {
      if (!held || mirrored()) return resume.apply(this, args);
      pendingResume.add(this);
      return Promise.resolve();
    };
    contextProto.suspend = function(...args) { pendingResume.delete(this); return suspend.apply(this, args); };
    contextProto.close = function(...args) { pendingResume.delete(this); return close.apply(this, args); };
  }
  const mediaSource = contextProto && contextProto.createMediaElementSource;
  function markWebAudio(element) {
    const state = track(element);
    if (state) { state.webAudio = true; if (!held) { state.scale = 1; volume.set.call(element, state.volume); } }
  }
  if (mediaSource) contextProto.createMediaElementSource = function(element) {
    const result = mediaSource.call(this, element);
    markWebAudio(element);
    return result;
  };
  if (window.MediaElementAudioSourceNode) {
    const MediaNode = window.MediaElementAudioSourceNode;
    window.MediaElementAudioSourceNode = new Proxy(MediaNode, {
      construct(target, args, newTarget) { const result = Reflect.construct(target, args, newTarget); if (args[1]?.mediaElement) markWebAudio(args[1].mediaElement); return result; }
    });
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) for (const item of record.addedNodes) {
      if (MediaElement && item instanceof MediaElement) track(item);
      if (item.querySelectorAll) item.querySelectorAll('audio,video').forEach(track);
    }
  });
  observer.observe(document, { childList: true, subtree: true });
  let timer;
  window.addEventListener('message', (event) => {
    if (event.source !== parent || !['ogm.entry-audio.release.v1', 'ogm.entry-audio.level.v1'].includes(event.data?.type)) return;
    if (event.data.type === 'ogm.entry-audio.level.v1' && held) return;
    const first = held;
    held = false;
    if (first) {
      for (const context of pendingResume) resume.call(context).catch(() => {});
      pendingResume.clear();
      for (const element of pendingPlay) play.call(element).catch(() => {});
      pendingPlay.clear();
    }
    level = Number.isFinite(event.data.volume) ? Math.max(0, Math.min(1, event.data.volume)) : 1;
    for (const [context, gain] of gates) {
      gain.gain.cancelScheduledValues(context.currentTime);
      gain.gain.setTargetAtTime(level, context.currentTime, 0.3);
    }
    eachMedia((element, state) => {
      if (first) mute.set.call(element, state.muted);
    });
    clearInterval(timer);
    const starts = new WeakMap();
    eachMedia((element, state) => starts.set(element, state.scale));
    let step = 0;
    timer = setInterval(() => {
      step += 1;
      eachMedia((element, state) => {
        const start = starts.get(element) ?? level;
        const target = state.webAudio ? 1 : level;
        state.scale = start + (target - start) * step / 12;
        volume.set.call(element, state.volume * state.scale);
      });
      if (step >= 12) clearInterval(timer);
    }, 100);
  });
})();`;
