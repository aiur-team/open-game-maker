import { freemem } from 'node:os';

import type { CliProcess } from './cli-process.js';

type Warm = { process: Pick<CliProcess, 'isAlive' | 'answer' | 'stop'>; clean(): Promise<void> };

/** An idle Claude CLI holds about 135 MB. */
const MAX_READY = 2;
const MIN_FREE_BYTES = 1_500_000_000;
/** An open chat asks for its history every 30 seconds. */
const EXPECTED_MS = 90_000;
/** Its sign-in and its connections get old. */
const MAX_AGE_MS = 15 * 60_000;

/**
 * Programs that have started and wait for a message: one for each person who may write soon, two at most. They end when
 * nobody is expected any more, and none starts while the host is short of memory.
 */
export function createWarmPool(start: () => Promise<Warm>, { free = freemem } = {}) {
  const expected = new Map<string, number>();
  let ready: (Warm & { since: number })[] = [];
  let starting = 0;
  let timer: NodeJS.Timeout | undefined;

  const end = ({ process, clean }: Warm) => {
    process.stop();
    void clean().catch(() => undefined);
  };
  function wanted(): number {
    const now = Date.now();
    for (const [who, at] of expected) if (now - at >= EXPECTED_MS) expected.delete(who);
    return Math.min(MAX_READY, expected.size);
  }
  /** As many as are wanted now. */
  function refill(): void {
    const count = wanted();
    const isGood = (warm: (typeof ready)[number]) => warm.process.isAlive() && Date.now() - warm.since < MAX_AGE_MS;
    const good = ready.filter(isGood);
    for (const warm of ready) if (!good.slice(0, count).includes(warm)) end(warm);
    ready = good.slice(0, count);
    clearTimeout(timer);
    if (count) timer = setTimeout(refill, EXPECTED_MS / 3).unref();
    while (ready.length + starting < count && free() > MIN_FREE_BYTES) {
      starting += 1;
      void start()
        .then((warm) => {
          if (wanted()) ready.push({ ...warm, since: Date.now() });
          else end(warm);
        })
        // The next message starts its own, and says what is wrong.
        .catch(() => undefined)
        .finally(() => (starting -= 1));
    }
  }
  return {
    expect(who: string): void {
      expected.set(who, Date.now());
      refill();
    },
    /** One that is ready. It answers once; `refill` after that starts the next. */
    take(): Warm | undefined {
      while (ready.length) {
        const warm = ready.shift()!;
        if (warm.process.isAlive()) return warm;
        end(warm);
      }
      return undefined;
    },
    refill,
  };
}
