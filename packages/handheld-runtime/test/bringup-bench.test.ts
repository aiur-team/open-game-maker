import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCpuBench } from '../js/bringup/bench.js';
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
  it('records the highest clock during the workload and excludes the sampling delay', () => {
    readMetrics
      .mockReturnValueOnce({ clockMHz: 1300, workUnits: 20 })
      .mockReturnValueOnce({ clockMHz: 1600, workUnits: 80 })
      .mockReturnValueOnce({ clockMHz: 1400, workUnits: 140 });
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(40)
      .mockReturnValueOnce(60)
      .mockReturnValueOnce(90);

    expect(runCpuBench(false)).toEqual({
      clockMHz: 1600,
      msPerTick: 1,
      workUnits: 120,
      msPerWorkUnit: 0.5,
    });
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
