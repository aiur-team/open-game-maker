/*
 * Host-owned game audio (#1636, #1668). On iPhone and iPad a game frame's AudioContext cannot start without a tap inside
 * the frame: WebKit only lets Web Audio start on the window's own transient activation, which a tap on the app page
 * never gives a cross-origin frame, and postMessage-forwarded gestures stopped counting for Web Audio in 2022 (WebKit
 * bug 247614). So when the host loads the game with `?audioOutput=host`, this script, installed before the game's
 * scripts, mirrors the game's Web Audio graph to the host over the MessagePort it posts (`{ ogmAudioOutput: 'host' }`).
 * The host rebuilds the graph on the app's AudioContext, which the title-screen tap unlocked, and plays it. The frame's
 * own contexts report the host's clock and state and never play. Engine-agnostic, so published builds need no rebuild.
 * Nodes made by a context's create*() methods are mirrored; anything the host cannot rebuild (script processors,
 * worklets, media elements) passes its input through or stays silent. Without the query parameter it does nothing.
 */
export const AUDIO_OUTPUT_FILE = '__ogm_audio_output_v4.js';

export const AUDIO_OUTPUT = `(() => {
  const Ctx = window.AudioContext;
  if (!Ctx || !window.AudioNode || window.__ogmAudioOutput) return;
  if (new URLSearchParams(location.search).get('audioOutput') !== 'host') return;
  window.__ogmAudioOutput = true;
  const Offline = window.OfflineAudioContext;
  const Base = window.BaseAudioContext || Ctx;
  const Scheduled = window.AudioScheduledSourceNode;
  const realtime = (context) => context instanceof Ctx && !(Offline && context instanceof Offline);
  let port = null;
  let queue = [];
  let transfer = [];
  let flushing = false;
  let nextId = 1;
  const ids = new WeakMap();
  const objects = new Map();
  const params = new WeakMap();
  /* WebKit drops a param's object when nothing holds it, and the next node.gain is a new one that params does not know:
     every later volume change was lost. So each node holds its own. */
  const held = new WeakMap();
  const buffers = new WeakMap();
  const encoded = new WeakMap();
  const contexts = new Map();
  const freed = window.FinalizationRegistry ? new FinalizationRegistry((id) => { objects.delete(id); send(['free', id]); }) : null;
  let clock = { time: 0, at: 0, state: 'suspended' };
  const flush = () => {
    flushing = false;
    if (!port || !queue.length) return;
    const ops = queue, moved = transfer;
    queue = [];
    transfer = [];
    try { port.postMessage({ ops }, moved); } catch {}
  };
  function send(op, moved) {
    queue.push(op);
    if (moved) transfer.push(...moved);
    if (port && !flushing) { flushing = true; queueMicrotask(flush); }
  }
  const contextId = (context) => {
    let entry = contexts.get(context);
    if (!entry) {
      entry = { id: nextId++, suspended: false, closed: false, seen: null };
      contexts.set(context, entry);
      send(['context', entry.id]);
    }
    return entry;
  };
  /* A page that comes back from the background has heard no tick for a while, though the host's sound stood still. Without
     a limit the game's clock runs ahead and then jumps back at the next tick, and an engine that measures how far a
     sound has played gets a negative offset, on which start() throws and the game stops. So: guess at most a little past the last tick, never go back. */
  let shown = 0;
  const hostTime = () => {
    const past = clock.state === 'running' ? Math.min((performance.now() - clock.at) / 1000, 0.5) : 0;
    return (shown = Math.max(shown, clock.time + past));
  };
  const stateOf = (entry) => entry.closed ? 'closed' : !port || entry.suspended ? 'suspended' : clock.state;
  const announce = () => {
    for (const [context, entry] of contexts) {
      const state = stateOf(entry);
      if (state === entry.seen) continue;
      entry.seen = state;
      try { context.dispatchEvent(new Event('statechange')); } catch {}
    }
  };
  const paramNames = (node) => {
    const names = [];
    for (let proto = Object.getPrototypeOf(node); proto && proto !== AudioNode.prototype; proto = Object.getPrototypeOf(proto))
      for (const name of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        if (!descriptor || !descriptor.get) continue;
        try { if (node[name] instanceof AudioParam) names.push(name); } catch {}
      }
    return names;
  };
  const register = (node, method, args) => {
    const id = nextId++;
    ids.set(node, id);
    if (Scheduled ? node instanceof Scheduled : typeof node.start === 'function') {
      objects.set(id, new WeakRef(node));
      /* The frame's own context can run (Chromium after a tap) and end a sound on its own clock, before the host plays
         it; a game that disconnects in onended then cut the host's copy. Only the host's report counts. */
      node.addEventListener('ended', (event) => { if (event.isTrusted) event.stopImmediatePropagation(); }, true);
    }
    freed && freed.register(node, id);
    send(['node', id, contextId(node.context).id, method, args]);
    held.set(node, paramNames(node).map((name) => {
      const param = node[name];
      params.set(param, [id, name]);
      return param;
    }));
    return id;
  };
  const clone = (value) => {
    if (value === null || ['number', 'string', 'boolean', 'undefined'].includes(typeof value)) return value;
    if (ArrayBuffer.isView(value)) return value.slice ? value.slice() : value;
    if (typeof AudioBuffer !== 'undefined' && value instanceof AudioBuffer) return { buffer: bufferId(value) };
    if (typeof PeriodicWave !== 'undefined' && value instanceof PeriodicWave) return { object: ids.get(value) || 0 };
    if (Array.isArray(value)) return value.map(clone);
    if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      const out = {};
      for (const key of Object.keys(value)) out[key] = clone(value[key]);
      return out;
    }
    return undefined;
  };
  function bufferId(buffer) {
    let id = buffers.get(buffer);
    if (id) return id;
    id = nextId++;
    buffers.set(buffer, id);
    freed && freed.register(buffer, id);
    const bytes = encoded.get(buffer);
    if (bytes) send(['encoded', id, bytes], [bytes]);
    else {
      const channels = [];
      for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
      send(['pcm', id, buffer.sampleRate, channels], channels.map((channel) => channel.buffer));
    }
    return id;
  }
  const target = (value) => {
    if (value instanceof AudioDestinationNode && realtime(value.context)) return { destination: contextId(value.context).id };
    if (value instanceof AudioParam) return params.has(value) ? { param: params.get(value) } : null;
    if (value instanceof AudioNode) return ids.has(value) ? { node: ids.get(value) } : null;
    return value;
  };
  const wrap = (proto, name, after, before) => {
    const original = proto && proto[name];
    if (typeof original !== 'function') return;
    proto[name] = function (...args) {
      if (before) before(this, args);
      const result = original.apply(this, args);
      try { after(this, args, result); } catch {}
      return result;
    };
  };
  for (const name of Object.getOwnPropertyNames(Base.prototype)) {
    if (!/^create/.test(name) || name === 'createBuffer') continue;
    wrap(Base.prototype, name, (context, args, made) => {
      if (!realtime(context) || !made) return;
      if (name === 'createPeriodicWave') {
        const id = nextId++;
        ids.set(made, id);
        send(['object', id, contextId(context).id, name, args.map(clone)]);
      } else if (made instanceof AudioNode) register(made, name, args.map(clone));
    });
  }
  const decode = Base.prototype.decodeAudioData;
  Base.prototype.decodeAudioData = function (data, ...rest) {
    if (!realtime(this) || !(data instanceof ArrayBuffer)) return decode.call(this, data, ...rest);
    const bytes = data.slice(0);
    const [done, failed] = rest;
    const keep = (buffer) => { if (buffer) encoded.set(buffer, bytes); return buffer; };
    const result = decode.call(this, data, done && ((buffer) => done(keep(buffer))), failed);
    return result && result.then ? result.then(keep) : result;
  };
  const connect = AudioNode.prototype.connect;
  const disconnect = AudioNode.prototype.disconnect;
  const silent = new WeakMap();
  const silence = (context) => {
    let gain = silent.get(context);
    if (!gain) {
      gain = context.createGain();
      gain.gain.value = 0;
      connect.call(gain, context.destination);
      silent.set(context, gain);
    }
    return gain;
  };
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!ids.has(this)) return connect.call(this, to, ...rest);
    const mirrored = target(to);
    if (mirrored) send(['connect', ids.get(this), mirrored, rest]);
    if (to instanceof AudioDestinationNode && realtime(to.context)) {
      connect.call(this, silence(to.context), ...rest);
      return to;
    }
    return connect.call(this, to, ...rest);
  };
  AudioNode.prototype.disconnect = function (...args) {
    if (!ids.has(this)) return disconnect.apply(this, args);
    const mirrored = args.map(target);
    if (!mirrored.includes(null)) send(['disconnect', ids.get(this), mirrored]);
    const to = args[0];
    if (to instanceof AudioDestinationNode && realtime(to.context)) args[0] = silence(to.context);
    try { return disconnect.apply(this, args); } catch (error) { if (args[0] !== to) return; throw error; }
  };
  /* A time in the past means now; the browser refuses a negative one. */
  const call = (proto, name) => wrap(proto, name, (node, args) => {
    if (ids.has(node)) send(['call', ids.get(node), name, args.map(clone)]);
  }, (_node, args) => {
    if (name !== 'start' && name !== 'stop') return;
    for (let i = 0; i < args.length; i++) if (typeof args[i] === 'number' && !(args[i] >= 0)) args[i] = 0;
  });
  /* AudioBufferSourceNode declares its own start(), shadowing AudioScheduledSourceNode's, so wrap every owner. */
  for (const name of ['start', 'stop'])
    for (const node of [Scheduled, window.AudioBufferSourceNode, window.OscillatorNode, window.ConstantSourceNode])
      if (node && Object.prototype.hasOwnProperty.call(node.prototype, name)) call(node.prototype, name);
  if (window.OscillatorNode) call(OscillatorNode.prototype, 'setPeriodicWave');
  for (const key of Object.getOwnPropertyNames(window)) {
    if (!/Node$/.test(key) || !window[key] || !(window[key].prototype instanceof AudioNode)) continue;
    const proto = window[key].prototype;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      if (!descriptor || !descriptor.set || /^on/.test(name)) continue;
      Object.defineProperty(proto, name, { ...descriptor, set(value) {
        /* A piece of streamed music plays once, and only in the app: this node gets a silent one, and nobody asks for
           the piece again. The silent one can end long before the piece does: only the app says when that ends. */
        const once = name === 'buffer' && value && value.ogmPlaysOnce === true && ids.has(this);
        descriptor.set.call(this, once ? this.context.createBuffer(1, 1, value.sampleRate) : value);
        if (once) this.addEventListener('ended', (event) => { if (event.isTrusted) event.stopImmediatePropagation(); });
        try {
          if (ids.has(this)) send(['set', ids.get(this), name, clone(value)]);
          if (once) send(['free', bufferId(value)]);
        } catch {}
      } });
    }
  }
  for (const name of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime',
    'setValueCurveAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime'])
    wrap(AudioParam.prototype, name, (param, args) => {
      if (params.has(param)) send(['param', params.get(param), name, args.map(clone)]);
    });
  const value = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
  if (value && value.set) Object.defineProperty(AudioParam.prototype, 'value', { ...value, set(next) {
    value.set.call(this, next);
    try { if (params.has(this)) send(['param', params.get(this), 'value', [next]]); } catch {}
  } });
  const timeOf = Object.getOwnPropertyDescriptor(Base.prototype, 'currentTime');
  const stateDescriptor = Object.getOwnPropertyDescriptor(Base.prototype, 'state');
  Object.defineProperty(Ctx.prototype, 'currentTime', { configurable: true, enumerable: true, get() {
    return port ? hostTime() : timeOf.get.call(this);
  } });
  Object.defineProperty(Ctx.prototype, 'state', { configurable: true, enumerable: true, get() {
    return port ? stateOf(contextId(this)) : stateDescriptor.get.call(this);
  } });
  const lifecycle = (name, apply) => {
    const original = Ctx.prototype[name];
    Ctx.prototype[name] = function (...args) {
      const entry = contextId(this);
      apply(entry);
      send(['state', entry.id, entry.closed ? 'closed' : entry.suspended ? 'suspended' : 'running']);
      if (name === 'close') try { original.apply(this, args); } catch {}
      queueMicrotask(announce);
      return Promise.resolve();
    };
  };
  lifecycle('resume', (entry) => { entry.suspended = false; });
  lifecycle('suspend', (entry) => { entry.suspended = true; });
  lifecycle('close', (entry) => { entry.closed = true; });
  /* Taps in the game never reach the app page, so tell the host when the player taps while its sound is stopped. */
  const gesture = (event) => {
    if (port && !event.repeat && clock.state !== 'running') port.postMessage({ gesture: true });
  };
  for (const type of ['pointerup', 'touchend', 'keydown']) window.addEventListener(type, gesture, true);
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || port || !event.ports[0]) return;
    if (!event.data || event.data.ogmAudioOutput !== 'host') return;
    port = event.ports[0];
    port.onmessage = ({ data }) => {
      if (!data) return;
      if (data.clock) {
        clock = { time: data.clock.time, at: performance.now(), state: data.clock.state };
        announce();
      }
      if (Array.isArray(data.ended)) for (const id of data.ended) {
        const node = objects.get(id) && objects.get(id).deref();
        objects.delete(id);
        if (node) try { node.dispatchEvent(new Event('ended')); } catch {}
      }
    };
    flushing = true;
    queueMicrotask(flush);
  });
})();`;
