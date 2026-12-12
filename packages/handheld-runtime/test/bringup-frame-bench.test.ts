import { afterEach, describe, expect, it, vi } from 'vitest';

import { runFrameBench } from '../js/bringup/bench.js';
import type { BringupMetrics } from '../js/bringup/runtime.js';

const { canvas, clearRect, loadImage, readMetrics } = vi.hoisted(() => {
  const clearRect = vi.fn();
  return {
    canvas: {
      width: 0,
      height: 0,
      getContext: () => ({ clearRect, drawImage() {} }),
    },
    clearRect,
    loadImage: vi.fn(async () => ({})),
    readMetrics: vi.fn<() => BringupMetrics>(),
  };
});

vi.mock('../js/bringup/runtime.js', () => ({
  runtime: { canvas, loadImage, sys: { bringupMetrics: readMetrics } },
}));

function setDisplay(width: number, height: number, scale: number): BringupMetrics {
  canvas.width = width;
  canvas.height = height;
  const metrics: BringupMetrics = {
    workUnits: 0,
    memAvailableKb: 80000,
    clockMHz: 1400,
    presenter: 'fbdev',
    width: 752,
    height: 560,
    scale,
    rotate180: false,
    firstFrameMs: 1,
    audioSink: 'null',
  };
  readMetrics.mockReturnValue(metrics);
  return metrics;
}

function useFrameClock(): (ms: number) => void {
  let now = 0;
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => {
    queueMicrotask(() => draw((now += 20)));
  });
  return (ms) => {
    now += ms;
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('native 752×560 frame benchmark', () => {
  it('draws each frame at full logical resolution and 1× scale', async () => {
    setDisplay(752, 560, 1);
    useFrameClock();

    await expect(runFrameBench('752x560', 'game', 1400)).resolves.toMatchObject({
      mode: '752x560',
      p95Ms: 20,
      fps: 50,
    });
    expect(clearRect).toHaveBeenCalledWith(0, 0, 752, 560);
  });

  it('rejects a half-resolution canvas scaled up to the same panel size', async () => {
    setDisplay(376, 280, 2);
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => queueMicrotask(() => draw(0)));

    await expect(runFrameBench('752x560', 'game', 1400)).resolves.toBeNull();
    expect(loadImage).not.toHaveBeenCalled();
  });
});

it('keeps over-cap clock readings and excludes the midpoint clock probe from frame timings', async () => {
  const metrics = setDisplay(320, 240, 2);
  const elapse = useFrameClock();
  readMetrics.mockReturnValueOnce(metrics).mockImplementationOnce(() => {
    elapse(100);
    return { ...metrics, clockMHz: 1400.4 };
  });

  await expect(runFrameBench('640x480', 'game', 1400)).resolves.toMatchObject({ clockMHz: 1401, p95Ms: 20, fps: 50 });
});
