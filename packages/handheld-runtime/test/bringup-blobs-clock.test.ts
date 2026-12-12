import { describe, expect, it, vi } from 'vitest';

import { createBlobsClock } from '../js/bringup/bench/blobs-clock.js';

describe('Blobs clock measurement', () => {
  it('retains an above-limit clock observed under load across completed cases', () => {
    const readMHz = vi
      .fn<() => number | null>()
      .mockReturnValue(1300)
      .mockReturnValueOnce(1300)
      .mockReturnValueOnce(1400.001)
      .mockReturnValueOnce(1380);
    const clock = createBlobsClock(readMHz, false);

    clock.sample();
    clock.sample();
    clock.sample();
    expect(clock.clockMHz).toBe(1401);

    clock.sample();
    clock.sample();
    clock.sample();
    expect(clock.clockMHz).toBe(1401);
  });

  it('leaves the aggregate unmeasured after a missing reading', () => {
    const readMHz = vi.fn<() => number | null>().mockReturnValue(1400);
    const clock = createBlobsClock(readMHz, false);
    clock.sample();
    expect(clock.clockMHz).toBe(1400);

    readMHz.mockReturnValueOnce(null);
    clock.sample();
    clock.sample();
    expect(clock.clockMHz).toBeNull();
  });

  it('does not attribute emulated timing to a hardware clock', () => {
    const readMHz = vi.fn(() => 1400);
    const clock = createBlobsClock(readMHz, true);
    clock.sample();

    expect(clock.clockMHz).toBeNull();
    expect(readMHz).not.toHaveBeenCalled();
  });
});
