(() => {
  const native = globalThis.ogm;
  const now = native.__now;
  const timers = [];
  const timersById = new Map();
  const frames = new Map();
  let frameQueue = [];
  let nextId = 1;
  let firingTimers = false;

  function before(a, b) {
    return a.due < b.due || (a.due === b.due && a.id < b.id);
  }

  function place(timer, index) {
    timer.index = index;
    timers[index] = timer;
  }

  function siftUp(timer, index) {
    while (index > 0) {
      const parent = (index - 1) >>> 1;
      if (!before(timer, timers[parent])) break;
      place(timers[parent], index);
      index = parent;
    }
    place(timer, index);
  }

  function removeTimer(timer) {
    const index = timer.index;
    const last = timers.pop();
    if (last === timer) return;
    if (index > 0 && before(last, timers[(index - 1) >>> 1])) {
      siftUp(last, index);
      return;
    }
    let hole = index;
    for (let child = hole * 2 + 1; child < timers.length; child = hole * 2 + 1) {
      if (child + 1 < timers.length && before(timers[child + 1], timers[child])) child++;
      if (!before(timers[child], last)) break;
      place(timers[child], hole);
      hole = child;
    }
    place(last, hole);
  }

  function schedule(callback, delay, args, repeat) {
    if (typeof callback !== 'function') throw new TypeError('timer callback must be a function');
    // A zero-delay callback registered by a timer needs another turn of the
    // clock. Otherwise a self-rescheduling timeout can keep this tick open.
    const ms = Math.min(Math.max(Number(delay) || 0, repeat || firingTimers ? 1 : 0), 2147483647);
    const timer = { id: nextId++, due: now() + ms, repeat: repeat ? ms : 0, callback, args, index: 0 };
    timersById.set(timer.id, timer);
    siftUp(timer, timers.length);
    return timer.id;
  }

  function clearTimer(id) {
    const timer = timersById.get(Number(id));
    if (!timer) return;
    removeTimer(timer);
    timersById.delete(timer.id);
  }

  globalThis.window = globalThis.self = globalThis;
  globalThis.performance = { now, timeOrigin: native.__realTime ? Date.now() - now() : native.__epoch };
  globalThis.setTimeout = (callback, delay, ...args) => schedule(callback, delay, args, false);
  globalThis.setInterval = (callback, delay, ...args) => schedule(callback, delay, args, true);
  globalThis.clearTimeout = globalThis.clearInterval = clearTimer;
  globalThis.requestAnimationFrame = (callback) => {
    if (typeof callback !== 'function') throw new TypeError('frame callback must be a function');
    const id = nextId++;
    frames.set(id, callback);
    frameQueue.push(id);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(Number(id));
  };
  globalThis.queueMicrotask = (callback) => {
    if (typeof callback !== 'function') throw new TypeError('microtask callback must be a function');
    Promise.resolve().then(() => callback());
  };

  globalThis.__ogmTick = (tick, nowMs) => {
    firingTimers = true;
    try {
      while (timers.length && timers[0].due <= nowMs) {
        const timer = timers[0];
        removeTimer(timer);
        if (timer.repeat) {
          timer.due += timer.repeat;
          siftUp(timer, timers.length);
        } else {
          timersById.delete(timer.id);
        }
        Reflect.apply(timer.callback, globalThis, timer.args);
      }
    } finally {
      firingTimers = false;
    }
    const pending = frameQueue;
    frameQueue = [];
    for (const id of pending) {
      const callback = frames.get(id);
      frames.delete(id);
      if (callback) callback(nowMs);
    }
    if (typeof globalThis.tick === 'function') globalThis.tick(tick);
  };

  globalThis.__ogmState = () => {
    if (typeof globalThis.render_game_to_text === 'function') {
      return JSON.parse(globalThis.render_game_to_text()).state;
    }
    return globalThis.state ?? null;
  };

  const padId = `OGM Player (${native.__padId})`;
  globalThis.navigator = {
    getGamepads() {
      const mask = native.__padMask();
      const buttons = Array.from({ length: 17 }, (_, index) => {
        const value = (mask >>> index) & 1;
        return { pressed: Boolean(value), touched: Boolean(value), value };
      });
      return [
        { id: padId, index: 0, connected: true, mapping: 'standard', timestamp: now(), axes: [0, 0, 0, 0], buttons },
        null,
        null,
        null,
      ];
    },
  };

  globalThis.console = {};
  for (const level of ['log', 'info', 'warn', 'error']) {
    console[level] = (...args) => native.__log(level, args.map((arg) => String(arg)).join(' '));
  }

  // Decode UTF-8 with replacement for ill-formed bytes, as response.text() does.
  function decodeText(buffer) {
    const valid = native.__decodeText(buffer);
    if (valid !== null) return valid;
    const bytes = new Uint8Array(buffer);
    let index = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    let text = '';
    while (index < bytes.length) {
      const first = bytes[index++];
      if (first < 0x80) {
        text += String.fromCharCode(first);
        continue;
      }
      let code = 0xfffd;
      if (first >= 0xc2 && first <= 0xf4) {
        const remaining = first < 0xe0 ? 1 : first < 0xf0 ? 2 : 3;
        code = first & (0x7f >>> (remaining + 1));
        for (let part = 0; part < remaining; part++) {
          const byte = bytes[index];
          const min = part === 0 && first === 0xe0 ? 0xa0 : part === 0 && first === 0xf0 ? 0x90 : 0x80;
          const max = part === 0 && first === 0xed ? 0x9f : part === 0 && first === 0xf4 ? 0x8f : 0xbf;
          if (byte === undefined || byte < min || byte > max) {
            code = 0xfffd;
            break;
          }
          index++;
          code = (code << 6) | (byte & 0x3f);
        }
      }
      text += String.fromCodePoint(code);
    }
    return text;
  }

  globalThis.fetch = async (input) => {
    const path = String(input);
    const data = native.__readFile(path);
    const ok = data !== null;
    const buffer = data ?? new ArrayBuffer(0);
    return {
      ok,
      status: ok ? 200 : 404,
      arrayBuffer: async () => buffer.slice(0),
      text: async () => decodeText(buffer),
      json: async () => JSON.parse(decodeText(buffer)),
    };
  };

  if (!native.__realTime) {
    const WallDate = globalThis.Date;
    const dateNow = () => native.__epoch + now();
    globalThis.Date = new Proxy(WallDate, {
      apply: () => new WallDate(dateNow()).toString(),
      construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [dateNow()], newTarget),
      get: (target, key, receiver) => (key === 'now' ? dateNow : Reflect.get(target, key, receiver)),
    });
    WallDate.prototype.constructor = globalThis.Date;

    let seed = native.__seed;
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let word = Math.imul(seed ^ (seed >>> 15), seed | 1);
      word ^= word + Math.imul(word ^ (word >>> 7), word | 61);
      return ((word ^ (word >>> 14)) >>> 0) / 4294967296;
    };
  }
})();
