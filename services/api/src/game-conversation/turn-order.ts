import type { AppDeps } from '../app/types.js';

// Each thread's newest turn in this process, held until its answer is saved and its work started: the next turn waits
// for it, so a quick "stop" sees the work the turn before it just started.
const tailByApp = new WeakMap<AppDeps, Map<string, Promise<void>>>();

/** Answers a thread's turns one at a time, in the order they were sent. */
export async function inTurn<T>(deps: AppDeps, threadKey: string, answer: () => Promise<T>): Promise<T> {
  let tails = tailByApp.get(deps);
  if (!tails) tailByApp.set(deps, (tails = new Map()));
  const before = tails.get(threadKey);
  let release!: () => void;
  const done = new Promise<void>((resolve) => (release = resolve));
  tails.set(threadKey, done);
  try {
    await before;
    return await answer();
  } finally {
    if (tails.get(threadKey) === done) tails.delete(threadKey);
    release();
  }
}
