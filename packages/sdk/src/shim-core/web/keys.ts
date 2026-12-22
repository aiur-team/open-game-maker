import type { ActionFrame } from '@ogm/contracts';

export type KeyBinding = {
  readonly action: string;
  readonly code: string;
  readonly key: string;
  readonly keyCode?: number;
  readonly preserveCode?: boolean;
};

const keypadArrows: Readonly<Record<string, string>> = {
  Numpad8: 'ArrowUp',
  Numpad2: 'ArrowDown',
  Numpad4: 'ArrowLeft',
  Numpad6: 'ArrowRight',
};

/** Safari can report arrow keys as keypad codes. */
export function normalizeKeyCode(code: string): string {
  return Object.hasOwn(keypadArrows, code) ? keypadArrows[code]! : code;
}

/** Look up the alternate physical spelling without overriding an explicit binding. */
export function alternateKeyCode(code: string): string | undefined {
  if (Object.hasOwn(keypadArrows, code)) return keypadArrows[code];
  return Object.entries(keypadArrows).find(([, arrow]) => arrow === code)?.[0];
}

type KeyEventType = 'keydown' | 'keyup' | 'keypress';
type Listener = EventListenerOrEventListenerObject;
type Registration = {
  type: KeyEventType;
  listener: Listener;
  capture: boolean;
  wrapper: EventListener;
  signal?: AbortSignal;
  abort: () => void;
};

function captureOption(options?: EventListenerOptions | boolean): boolean {
  return typeof options === 'boolean' ? options : (options?.capture ?? false);
}

function createKeyListeners(target: EventTarget) {
  const active = new Set<Registration>();
  function remove(entry: Registration): void {
    target.removeEventListener(entry.type, entry.wrapper, entry.capture);
    entry.signal?.removeEventListener('abort', entry.abort);
    active.delete(entry);
  }
  return {
    add(type: KeyEventType, listener: Listener, options?: AddEventListenerOptions | boolean) {
      const settings = typeof options === 'boolean' ? { capture: options } : options;
      const capture = captureOption(settings);
      const once = settings?.once ?? false;
      for (const entry of active) if (entry.signal?.aborted) remove(entry);
      if (
        settings?.signal?.aborted ||
        [...active].some((r) => r.type === type && r.listener === listener && r.capture === capture)
      )
        return;
      const entry: Registration = {
        type,
        listener,
        capture,
        signal: settings?.signal,
        abort: () => remove(entry),
        wrapper(event) {
          if (entry.signal?.aborted) {
            remove(entry);
            return;
          }
          if (once) remove(entry);
          if (typeof listener === 'function') listener.call(target, event);
          else listener.handleEvent(event);
        },
      };
      target.addEventListener(type, entry.wrapper, { capture, passive: settings?.passive, signal: entry.signal });
      active.add(entry);
      entry.signal?.addEventListener('abort', entry.abort, { once: true });
    },
    remove(type: KeyEventType, listener: Listener, options?: EventListenerOptions | boolean) {
      const capture = captureOption(options);
      const entry = [...active].find((r) => r.type === type && r.listener === listener && r.capture === capture);
      if (entry) remove(entry);
    },
    dispose() {
      for (const entry of active) remove(entry);
    },
  };
}

function createEdgeDispatcher(target: EventTarget, clock: { now(): number }, drain: () => void) {
  let depth = 0;
  function run(action: () => void): void {
    depth += 1;
    try {
      action();
    } finally {
      depth -= 1;
      if (depth === 0) drain();
    }
  }
  function send(event: KeyboardEvent): void {
    Object.defineProperty(event, 'timeStamp', { value: clock.now() });
    target.dispatchEvent(event);
  }
  function emit(type: 'keydown' | 'keyup', binding: Omit<KeyBinding, 'action'>): void {
    const code = binding.preserveCode ? binding.code : normalizeKeyCode(binding.code);
    const key = code === binding.code ? binding.key : code;
    const event = new KeyboardEvent(type, { code, key, cancelable: true, repeat: false });
    if (binding.keyCode !== undefined) {
      const arrows: Record<string, number> = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
      const keyCode = code === binding.code ? binding.keyCode : (arrows[code] ?? binding.keyCode);
      Object.defineProperties(event, { keyCode: { value: keyCode }, which: { value: keyCode } });
    }
    run(() => send(event));
  }
  return {
    get active() {
      return depth > 0;
    },
    emit,
    text(character: string): void {
      // Emscripten's SDL keyboard callback reads charCode as a Unicode code point.
      const charCode = character.codePointAt(0)!;
      const event = new KeyboardEvent('keypress', { key: character, cancelable: true });
      Object.defineProperties(event, {
        charCode: { value: charCode },
        keyCode: { value: charCode },
        which: { value: charCode },
      });
      run(() => send(event));
    },
    tap(key: 'Enter' | 'Backspace'): void {
      const binding = { key, code: key, keyCode: key === 'Enter' ? 13 : 8 };
      // Drain queued frame and lifecycle changes only after both edges.
      run(() => {
        emit('keydown', binding);
        emit('keyup', binding);
      });
    },
  };
}

function textKeyApi(
  edges: ReturnType<typeof createEdgeDispatcher>,
  enabled: () => boolean,
  held: (code: string) => boolean,
) {
  return {
    text(value: string): void {
      for (const character of value) {
        if (!enabled() || edges.active) break;
        edges.text(character);
      }
    },
    tapKey(key: 'Enter' | 'Backspace'): void {
      if (enabled() && !edges.active && !held(key)) edges.tap(key);
    },
  };
}

function createFrameQueue(process: (frame: ActionFrame) => void, active: () => boolean, flush: () => boolean) {
  const pending: ActionFrame[] = [];
  let revision = 0;
  let draining = false;
  return {
    get revision() {
      return revision;
    },
    submit(frame: ActionFrame) {
      if (!active()) return process(frame);
      revision += 1;
      pending.push(frame);
    },
    drain() {
      if (draining) return;
      draining = true;
      try {
        while (flush() || pending.length > 0) {
          const frame = pending.shift();
          if (frame) process(frame);
        }
      } finally {
        draining = false;
      }
    },
    clear() {
      pending.length = 0;
    },
  };
}

function privateInputApi(listeners: ReturnType<typeof createKeyListeners>, disposed: () => boolean) {
  return {
    /** The transformed game probe receives no physical devices. */
    getGamepads(): Gamepad[] {
      return [];
    },
    addKeyListener(type: KeyEventType, listener: Listener, options?: AddEventListenerOptions | boolean) {
      if (disposed()) throw new Error('JS-loop input is disposed');
      listeners.add(type, listener, options);
    },
    removeKeyListener(type: KeyEventType, listener: Listener, options?: EventListenerOptions | boolean) {
      listeners.remove(type, listener, options);
    },
  };
}

/** Send host input to a private target, keeping physical keyboard events separate. */
export function createKeyInput(
  bindings: readonly KeyBinding[],
  clock: { now(): number },
  page: Window,
  keyTarget: EventTarget = new EventTarget(),
) {
  const listeners = new AbortController();
  const keyListeners = createKeyListeners(keyTarget);
  const held = new Set<string>();
  const blocked = new Set<string>();
  let paused = true;
  let disposed = false;
  let disposePending = false;
  let releasePending = false;
  const frames = createFrameQueue(
    processFrame,
    () => edges.active,
    () => {
      if (disposePending) {
        finishDispose();
        return false;
      }
      if (!releasePending) return false;
      releasePending = false;
      release();
      return true;
    },
  );
  const edges = createEdgeDispatcher(keyTarget, clock, frames.drain);

  function release(): void {
    for (const binding of bindings) {
      if (!held.delete(binding.action)) continue;
      blocked.add(binding.action);
      edges.emit('keyup', binding);
    }
  }

  function finishDispose(): void {
    disposePending = false;
    releasePending = false;
    frames.clear();
    release();
    keyListeners.dispose();
    listeners.abort();
    blocked.clear();
  }

  function requestRelease(): void {
    if (edges.active) releasePending = true;
    else release();
  }

  function processFrame(frame: ActionFrame): void {
    const revision = frames.revision;
    if (frame.cancelPending) requestRelease();
    for (const binding of bindings) {
      if (disposed || frames.revision !== revision) break;
      const { action } = binding;
      const value = frame.actions[action];
      if (value !== true) {
        blocked.delete(action);
        if (held.delete(action)) edges.emit('keyup', binding);
      } else if (paused || frame.cancelPending) {
        blocked.add(action);
      } else if (!blocked.has(action) && !held.has(action)) {
        held.add(action);
        edges.emit('keydown', binding);
      }
    }
  }

  page.addEventListener('blur', requestRelease, { signal: listeners.signal });
  return {
    ...privateInputApi(keyListeners, () => disposed),
    ...textKeyApi(
      edges,
      () => !paused && !disposed,
      (code) => bindings.some((binding) => binding.code === code && held.has(binding.action)),
    ),
    dispatch(frame: ActionFrame) {
      if (disposed || frame.playerIndex !== 0 || frame.source === 'network') return;
      frames.submit(frame);
    },
    setPaused(value: boolean) {
      if (disposed) return;
      paused = value;
      if (value) requestRelease();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (edges.active) disposePending = true;
      else finishDispose();
    },
  };
}
