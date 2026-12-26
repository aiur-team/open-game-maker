export interface PauseSource {
  isPaused(): boolean;
  onChange(callback: (paused: boolean) => void): () => void;
}

export function createPauseSource() {
  let paused = false;
  const listeners = new Set<(paused: boolean) => void>();
  return {
    isPaused: () => paused,
    onChange(callback: (value: boolean) => void) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    set(value: boolean) {
      if (paused === value) return;
      paused = value;
      for (const listener of listeners) listener(value);
    },
  };
}

/** Paused while the page is hidden; never paused without a document. */
export function pageHidden(): PauseSource {
  const hidden = () => globalThis.document?.visibilityState === 'hidden';
  return {
    isPaused: hidden,
    onChange(callback) {
      const listener = () => callback(hidden());
      globalThis.document?.addEventListener('visibilitychange', listener);
      return () => globalThis.document?.removeEventListener('visibilitychange', listener);
    },
  };
}

/** Count only time when the owning host is not paused. */
export function pausableTimeout(callback: () => void, milliseconds: number, source?: PauseSource): () => void {
  let remaining = milliseconds;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let unsubscribe = () => {};
  const update = (paused: boolean) => {
    if (stopped) return;
    if (paused && timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (performance.now() - started));
    } else if (!paused && timer === undefined) {
      started = performance.now();
      timer = setTimeout(() => {
        stopped = true;
        timer = undefined;
        unsubscribe();
        callback();
      }, remaining);
    }
  };
  unsubscribe = source?.onChange(update) ?? unsubscribe;
  update(source?.isPaused() ?? false);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    unsubscribe();
  };
}

/** Delay an engine entry point until the host resumes, without delaying teardown. */
export function createResumeGate(source?: PauseSource) {
  let unsubscribe = () => {};
  return {
    defer(action: () => void): boolean {
      if (!source?.isPaused()) return false;
      unsubscribe();
      unsubscribe = source.onChange((paused) => {
        if (paused) return;
        unsubscribe();
        unsubscribe = () => {};
        action();
      });
      return true;
    },
    dispose() {
      unsubscribe();
      unsubscribe = () => {};
    },
  };
}
/** Apply reentrant pause requests after the native port completes its current transition. */
export function serializePausePort(port: { setPaused(paused: boolean): void }, disposed: () => boolean) {
  let updating = false;
  let current: boolean | undefined;
  let pending: boolean | undefined;
  return (paused: boolean) => {
    pending = updating && paused === current ? undefined : paused;
    if (updating) return false;
    updating = true;
    try {
      while (pending !== undefined && !disposed()) {
        current = pending;
        pending = undefined;
        port.setPaused(current);
      }
    } finally {
      pending = undefined;
      updating = false;
    }
    return true;
  };
}
