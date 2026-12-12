import { afterEach, expect, it, vi } from 'vitest';

import { buildReport, checkReport, initialSteps } from '../js/bringup/report.js';
import type { BringupSteps, FrameBench } from '../js/bringup/report.js';
import type { BringupMetrics } from '../js/bringup/runtime.js';

const { frames, readText, writeAtomic, readMetrics, runFrameBench, exit } = vi.hoisted(() => ({
  frames: [] as FrameRequestCallback[],
  readText: vi.fn<(path: string) => string | null>(),
  writeAtomic: vi.fn<(path: string, value: string) => void>(),
  readMetrics: vi.fn<() => BringupMetrics>(),
  runFrameBench: vi.fn<() => Promise<FrameBench>>(),
  exit: vi.fn<(code: number) => void>(),
}));

vi.mock('../js/bringup/runtime.js', () => {
  const env: Record<string, string> = {
    OGM_BRINGUP_STEP: 'bench',
    OGM_BRINGUP_PRESENTER: 'sdl2',
    OGM_BRINGUP_MODE: '640x480',
    OGM_BRINGUP_CLOCK: 'ui',
    OGM_BRINGUP: '/card/OGM/bringup',
    OGM_RUN: '/tmp/bringup',
  };
  return {
    nextFrame: () => new Promise<number>((resolve) => frames.push(resolve)),
    runtime: {
      fs: { readText, writeAtomic },
      sys: { env: (name: string) => env[name] ?? null, bringupMetrics: readMetrics, exit },
    },
  };
});

vi.mock('../js/bringup/bench.js', () => ({ calibrationClock: () => 0, FRAME_COUNT: 300, runFrameBench }));
vi.mock('../js/bringup/screen.js', () => ({ screen: vi.fn() }));

const metrics: BringupMetrics = {
  presenter: 'none',
  workUnits: 0,
  memAvailableKb: 80_000,
  clockMHz: 1400.4,
  width: 0,
  height: 0,
  scale: 0,
  rotate180: false,
  firstFrameMs: null,
  audioSink: 'null',
};

const frame: FrameBench = { mode: '640x480', clock: 'ui', clockMHz: 1401, p50Ms: 20, p95Ms: 25, fps: 50 };

afterEach(() => {
  frames.length = 0;
  vi.clearAllMocks();
  vi.resetModules();
});

it.each([true, false])(
  'measures the physical backend after presentation (available at orientation: %s)',
  async (available) => {
    const steps = initialSteps(false);
    steps.presenters.sdl2.available = available;
    steps.presenters.sdl2.orientationOk = available ? true : null;
    readText.mockReturnValue(JSON.stringify(steps));
    readMetrics.mockReturnValue(metrics);
    runFrameBench.mockResolvedValue(frame);

    await import('../js/bringup/main.js');
    expect(frames).toHaveLength(1);
    frames.shift()?.(0);
    // Native presentation runs after the first tick's JS jobs have drained.
    await Promise.resolve();
    expect(readMetrics).not.toHaveBeenCalled();
    readMetrics.mockReturnValue({ ...metrics, presenter: 'sdl2', width: 752, height: 560, scale: 2, firstFrameMs: 1 });
    expect(frames).toHaveLength(1);
    frames.shift()?.(20);

    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(runFrameBench).toHaveBeenCalledWith('640x480', 'ui', 1400.4, expect.any(Function), false);
    expect(writeAtomic).toHaveBeenCalledOnce();
    const saved = JSON.parse(writeAtomic.mock.calls[0][1]) as BringupSteps;
    expect(saved.presenters.sdl2).toMatchObject({
      available: true,
      orientationOk: available ? true : null,
      frames: [frame],
    });
    expect(() => checkReport(buildReport('', saved))).not.toThrow();
  },
);
