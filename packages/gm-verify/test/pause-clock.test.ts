import { describe, expect, it } from 'vitest';

import { pauseClockAhead } from '../src/browser.js';

/**
 * A page whose installed clock keeps running while Node waits on it: each round trip costs the next delay in
 * `roundTripsMs`, and pauseAt throws Playwright's own error when its target is already past.
 */
function slowPage(roundTripsMs: number[]) {
  let time = 1_000_000;
  const trips = [...roundTripsMs];
  const pauses: number[] = [];
  const trip = () => {
    time += trips.shift() ?? 5;
  };
  const page = {
    evaluate: async () => {
      const now = time;
      trip();
      return now;
    },
    clock: {
      pauseAt: async (target: number | string | Date) => {
        trip();
        const at = Number(target);
        if (at < time) throw new Error('clock.pauseAt: Error: Cannot fast-forward to the past');
        pauses.push(at);
        time = at;
      },
    },
  };
  return { page: page as unknown as Parameters<typeof pauseClockAhead>[0], pauses };
}

describe('pauseClockAhead', () => {
  it('retries with fresh page time when a slow round trip makes the target past (#2366)', async () => {
    /* Read takes 80 ms, the pause another 80 ms: 160 ms passed, so now + 100 is past. */
    const { page, pauses } = slowPage([80, 80, 5, 5]);
    await pauseClockAhead(page);
    expect(pauses).toHaveLength(1);
  });

  it('keeps widening the lead while the host stays slow', async () => {
    const { page, pauses } = slowPage([150, 150, 150, 150, 150, 150]);
    await pauseClockAhead(page);
    expect(pauses).toHaveLength(1);
  });

  it('gives up after its attempts and rethrows other errors at once', async () => {
    const { page } = slowPage(Array<number>(20).fill(10_000));
    await expect(pauseClockAhead(page, 100, 3)).rejects.toThrow('Cannot fast-forward to the past');

    let calls = 0;
    const broken = {
      evaluate: async () => 0,
      clock: {
        pauseAt: async () => {
          calls++;
          throw new Error('Target page, context or browser has been closed');
        },
      },
    };
    await expect(pauseClockAhead(broken as unknown as Parameters<typeof pauseClockAhead>[0])).rejects.toThrow(
      'has been closed',
    );
    expect(calls).toBe(1);
  });
});
