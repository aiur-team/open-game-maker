export interface JsLoopFrameDriver {
  now(): number;
  request(callback: FrameRequestCallback): number;
  cancel(id: number): void;
  report(error: unknown): void;
}

const MAX_QUEUED = 2048;
const MAX_PER_FRAME = 128;
const MAX_DELAY = 2_147_483_647;

type Timer = { call: () => void; deadline: number; interval?: number };

function invoke(driver: JsLoopFrameDriver, callback: () => void): void {
  try {
    callback();
  } catch (error) {
    driver.report(error);
  }
}

function timerMethods(timers: Map<number, Timer>, allocate: () => number, now: () => number, schedule: () => void) {
  function add(repeat: boolean, handler: (...args: unknown[]) => void, delay = 0, args: unknown[]): number {
    if (typeof handler !== 'function') throw new TypeError('JS-loop timers require a function');
    const milliseconds = Number.isFinite(delay) ? Math.min(MAX_DELAY, Math.max(0, delay)) : 0;
    const id = allocate();
    timers.set(id, {
      call: () => handler(...args),
      deadline: now() + milliseconds,
      ...(repeat ? { interval: milliseconds } : {}),
    });
    schedule();
    return id;
  }
  return {
    setTimeout: (handler: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
      add(false, handler, delay, args),
    setInterval: (handler: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
      add(true, handler, delay, args),
    clearTimer: (id: number) => void timers.delete(id),
  };
}

/** Only transformed game modules use this clock. Host timers and animation frames remain native. */
export function createJsLoopClock(driver: JsLoopFrameDriver) {
  let raw = driver.now();
  let gameTime = 0;
  let nextId = 0;
  let requested: number | undefined;
  let paused = true;
  let disposed = false;
  let dispatching = false;
  const frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, Timer>();

  function now(): number {
    return paused || dispatching ? gameTime : gameTime + Math.max(0, driver.now() - raw);
  }

  function schedule(): void {
    if (!disposed && !paused && !dispatching && requested === undefined && (frames.size || timers.size)) {
      requested = driver.request(tick);
    }
  }

  function tick(timestamp: number): void {
    requested = undefined;
    if (disposed || paused) return;
    const observed = Math.max(raw, timestamp, driver.now());
    gameTime += observed - raw;
    raw = observed;
    dispatching = true;
    try {
      const currentFrames = [...frames.keys()].slice(0, MAX_PER_FRAME);
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.deadline <= gameTime)
        .sort((left, right) => left[1].deadline - right[1].deadline || left[0] - right[0])
        .slice(0, MAX_PER_FRAME);
      for (const [id, timer] of due) {
        if (paused || disposed) break;
        if (!timers.has(id)) continue;
        if (timer.interval === undefined) timers.delete(id);
        else timer.deadline = gameTime + timer.interval;
        invoke(driver, timer.call);
      }
      for (const id of currentFrames) {
        if (paused || disposed) break;
        const callback = frames.get(id);
        if (!callback) continue;
        frames.delete(id);
        invoke(driver, () => callback(gameTime));
      }
    } finally {
      dispatching = false;
      schedule();
    }
  }

  function allocate(): number {
    if (disposed) throw new Error('JS-loop clock is disposed');
    if (frames.size + timers.size >= MAX_QUEUED) throw new RangeError('JS-loop callback budget exceeded');
    return ++nextId;
  }

  return {
    now,
    requestAnimationFrame(callback: FrameRequestCallback): number {
      if (typeof callback !== 'function') throw new TypeError('JS-loop RAF requires a function');
      const id = allocate();
      frames.set(id, callback);
      schedule();
      return id;
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id);
    },
    ...timerMethods(timers, allocate, now, schedule),
    setPaused(value: boolean) {
      if (paused === value || disposed) return;
      gameTime = now();
      raw = driver.now();
      paused = value;
      if (paused && requested !== undefined) {
        driver.cancel(requested);
        requested = undefined;
      }
      schedule();
    },
    dispose() {
      gameTime = now();
      paused = true;
      disposed = true;
      if (requested !== undefined) driver.cancel(requested);
      requested = undefined;
      frames.clear();
      timers.clear();
    },
  };
}
