import type { ActionFrame } from '@ogm/contracts';

import type { JsLoopKeyBinding } from './config.js';

/** The game's staged listeners subscribe to a private target. The host still sees the real keyboard. */
export function createJsLoopInput(bindings: readonly JsLoopKeyBinding[], clock: { now(): number }, page: Window) {
  const keyTarget = new EventTarget();
  const listeners = new AbortController();
  const held = new Set<string>();
  const blocked = new Set<string>();
  let paused = true;
  let disposed = false;

  function edge(type: 'keydown' | 'keyup', binding: JsLoopKeyBinding): void {
    const event = new KeyboardEvent(type, { code: binding.code, key: binding.key, cancelable: true, repeat: false });
    Object.defineProperty(event, 'timeStamp', { value: clock.now() });
    keyTarget.dispatchEvent(event);
  }

  function release(): void {
    for (const binding of bindings) {
      if (!held.delete(binding.action)) continue;
      blocked.add(binding.action);
      edge('keyup', binding);
    }
  }

  page.addEventListener('blur', release, { signal: listeners.signal });
  return {
    addKeyListener(
      type: 'keydown' | 'keyup',
      listener: EventListenerOrEventListenerObject,
      options?: AddEventListenerOptions | boolean,
    ) {
      if (disposed) throw new Error('JS-loop input is disposed');
      keyTarget.addEventListener(type, listener, options);
    },
    removeKeyListener(
      type: 'keydown' | 'keyup',
      listener: EventListenerOrEventListenerObject,
      options?: EventListenerOptions | boolean,
    ) {
      keyTarget.removeEventListener(type, listener, options);
    },
    /** The transformed game probe receives no physical devices. */
    getGamepads(): Gamepad[] {
      return [];
    },
    dispatch(frame: ActionFrame) {
      if (disposed || frame.playerIndex !== 0 || frame.source === 'network') return;
      if (frame.cancelPending) release();
      for (const binding of bindings) {
        const { action } = binding;
        const value = frame.actions[action];
        if (value !== true) {
          blocked.delete(action);
          if (held.delete(action)) edge('keyup', binding);
        } else if (paused || frame.cancelPending) {
          blocked.add(action);
        } else if (!blocked.has(action) && !held.has(action)) {
          held.add(action);
          edge('keydown', binding);
        }
      }
    },
    setPaused(value: boolean) {
      if (disposed) return;
      paused = value;
      if (value) release();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      listeners.abort();
      blocked.clear();
    },
  };
}
