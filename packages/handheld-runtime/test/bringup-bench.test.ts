import { afterEach, describe, expect, it, vi } from 'vitest';

import { calibrationClock, runCpuBench } from '../js/bringup/bench.js';
import type { BringupMetrics } from '../js/bringup/runtime.js';

const { readMetrics } = vi.hoisted(() => ({
  readMetrics: vi.fn<() => Pick<BringupMetrics, 'clockMHz' | 'workUnits'>>(),
}));

vi.mock('../js/bringup/runtime.js', () => ({
  runtime: { sys: { bringupMetrics: readMetrics } },
}));

afterEach(() => {
  readMetrics.mockReset();
  vi.restoreAllMocks();
});

describe('QuickJS calibration', () => {
  it('records a consistent clock during the workload and excludes the sampling delay', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 80 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 140 });
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(40)
      .mockReturnValueOnce(60)
      .mockReturnValueOnce(90);

    expect(runCpuBench(false)).toEqual({
      clockMHz: 1400,
      msPerTick: 1,
      workUnits: 120,
      msPerWorkUnit: 0.5,
    });
  });

  it('does not attribute a variable-clock workload to a fixed frequency', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1300, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 80 })
      .mockReturnValueOnce({ clockMHz: 1300, workUnits: 140 });

    expect(runCpuBench(false)).toMatchObject({ clockMHz: null, workUnits: 120 });
  });

  it('rejects different measured frequencies that round to the same MHz', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1399.1, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: 1399.5, workUnits: 80 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 140 });

    expect(runCpuBench(false).clockMHz).toBeNull();
  });

  it('ranks a usable game-clock sample above slower or unqualified calibration', () => {
    const sample = { clockMHz: 1400, msPerTick: 1, workUnits: 10, msPerWorkUnit: 0.1 };
    expect(calibrationClock(sample)).toBeGreaterThan(calibrationClock({ ...sample, clockMHz: 1344 }));
    expect(calibrationClock({ ...sample, clockMHz: 1600 })).toBe(0);
    expect(calibrationClock({ ...sample, msPerWorkUnit: null })).toBe(0);
  });

  it('leaves the clock unmeasured when a hardware reading is missing', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: null, workUnits: 80 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 140 });

    expect(runCpuBench(false).clockMHz).toBeNull();
  });

  it('keeps the emulated work count without attributing it to a hardware clock', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 140 });

    expect(runCpuBench(true)).toMatchObject({ clockMHz: null, workUnits: 120 });
  });
});
