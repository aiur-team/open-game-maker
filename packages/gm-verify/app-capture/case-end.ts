import type { CaseFacts } from './case-facts';

/** `awayMs`: time out of play, which the case gets on top of its time, up to as much again. */
export type Health = { crashed: boolean; doing: string; awayMs: number; facts: CaseFacts };

/** The case ran out of its time. */
export class OutOfTime extends Error {}

/** Rejects `late` at `end`, or as much later as the game was out of play meanwhile, at most `mostMs`. */
export function cutOff(end: number, mostMs: number, health: Health) {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    const stop = () => {
      const left = end + Math.min(health.awayMs, mostMs) - Date.now();
      if (left > 0) timer = setTimeout(stop, left);
      else reject(new OutOfTime(`not done after ${Math.round(mostMs / 1000)} s, while ${health.doing}`));
    };
    timer = setTimeout(stop, end - Date.now());
  });
  return { late, clear: () => clearTimeout(timer) };
}

/**
 * Playwright takes a SIGTERM to close its browser, which would then count as one that crashed and be opened again. And
 * an API that is gone waits for no result, while the next one plays the same build into the same folder.
 */
export function endWithParent(): void {
  process.on('SIGTERM', () => process.exit(143));
  const parent = process.ppid;
  setInterval(() => process.ppid !== parent && process.exit(143), 2_000).unref();
}
