// Netlify bills every request the app proxies, so a tab nobody is looking at stops polling (#3002). "Awake" is a
// visible tab touched in the last two minutes. It is TanStack Query's focus state, so every `refetchInterval` pauses
// with it and stale queries are read again on wake; the hand-rolled timers and streams follow it through the helpers
// below.
import { focusManager } from '@tanstack/react-query';

export const IDLE_AFTER_MS = 120_000;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll', 'focus'] as const;

let watching = false;
let lastActive = 0;
let holds = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let wokeFromIdle = false;

function evaluate(): void {
  if (!watching) return;
  clearTimeout(idleTimer);
  const left = holds > 0 ? Infinity : lastActive + IDLE_AFTER_MS - Date.now();
  const awake = document.visibilityState !== 'hidden' && left > 0;
  if (awake && left !== Infinity) idleTimer = setTimeout(evaluate, left);
  focusManager.setFocused(awake);
}

/** Something worth staying awake for happened: the owner touched the page, or a live reply arrived. */
export function poke(): void {
  lastActive = Date.now();
  if (focusManager.isFocused()) return;
  wokeFromIdle = document.visibilityState !== 'hidden';
  evaluate();
}

/**
 * Which stale queries to read again on waking. Coming back to a hidden tab reads them all, as it always has. A touch
 * after an idle spell reads only the polled ones: nobody left the page, so what loads once (the game's design, its
 * grants) must not reload under the player.
 */
export function refetchOnWake(query: { observers: readonly { options: { refetchInterval?: unknown } }[] }): boolean {
  if (!wokeFromIdle) return true;
  // A function says for itself whether it is polling now (#3705): the game's design stops once there is a build.
  return query.observers.some(({ options: { refetchInterval } }) =>
    Boolean(
      typeof refetchInterval === 'function' ? (refetchInterval as (asked: unknown) => unknown)(query) : refetchInterval,
    ),
  );
}

/** Stays awake, while visible, until released: a hands-free voice call has no input to watch. */
export function holdAwake(): () => void {
  holds += 1;
  evaluate();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds -= 1;
    lastActive = Date.now();
    evaluate();
  };
}

export function watchAwake(): () => void {
  const visibility = () => {
    if (document.visibilityState !== 'hidden') lastActive = Date.now();
    wokeFromIdle = false;
    evaluate();
  };
  watching = true;
  wokeFromIdle = false;
  lastActive = Date.now();
  for (const name of ACTIVITY) window.addEventListener(name, poke, { capture: true, passive: true });
  document.addEventListener('visibilitychange', visibility);
  evaluate();
  return () => {
    watching = false;
    clearTimeout(idleTimer);
    for (const name of ACTIVITY) window.removeEventListener(name, poke, { capture: true });
    document.removeEventListener('visibilitychange', visibility);
    focusManager.setFocused(undefined);
  };
}

export function isAwake(): boolean {
  return focusManager.isFocused();
}

export function onAwakeChange(listener: (awake: boolean) => void): () => void {
  return focusManager.subscribe(listener);
}

/** `setTimeout` that, when it falls due in a sleeping tab, waits for the tab to wake. */
export function awakeTimeout(run: () => void, ms: number): () => void {
  let stopWaiting: (() => void) | undefined;
  const timer = setTimeout(() => {
    if (isAwake()) return run();
    stopWaiting = onAwakeChange((awake) => {
      if (!awake || !stopWaiting) return;
      stopWaiting();
      stopWaiting = undefined;
      run();
    });
  }, ms);
  return () => {
    clearTimeout(timer);
    stopWaiting?.();
    stopWaiting = undefined;
  };
}

/** `setInterval` that does nothing while the tab sleeps, and runs once on wake if a run fell due. */
export function awakeInterval(run: () => void, ms: number): () => void {
  let stopped = false;
  let cancel: () => void;
  const schedule = () => {
    cancel = awakeTimeout(() => {
      run();
      if (!stopped) schedule();
    }, ms);
  };
  schedule();
  return () => {
    stopped = true;
    cancel();
  };
}

/** Holds a connection open only while the tab is awake; `connect` returns its own disconnect. */
export function whileAwake(connect: () => () => void): () => void {
  return connectWhile(isAwake, onAwakeChange, connect);
}

/** As `whileAwake`, but an idle tab that is still visible keeps its connection. */
export function whileVisible(connect: () => () => void): () => void {
  const visible = () => document.visibilityState !== 'hidden';
  const subscribe = (listener: () => void) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  };
  return connectWhile(visible, subscribe, connect);
}

function connectWhile(
  wanted: () => boolean,
  subscribe: (listener: () => void) => () => void,
  connect: () => () => void,
): () => void {
  let disconnect: (() => void) | undefined;
  const update = () => {
    if (wanted()) disconnect ??= connect();
    else {
      disconnect?.();
      disconnect = undefined;
    }
  };
  const unsubscribe = subscribe(update);
  update();
  return () => {
    unsubscribe();
    disconnect?.();
    disconnect = undefined;
  };
}
