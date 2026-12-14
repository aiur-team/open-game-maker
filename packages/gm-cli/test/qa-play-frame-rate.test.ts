import { afterEach, expect, it, vi } from 'vitest';
import { classifyPlayFrameRate, waitForFrameBudget } from '../src/qa-play-frame-rate.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('classifies a starved shell as a host problem at the frame floor', () => {
  expect(classifyPlayFrameRate(0)).toContain('host frame starvation');
  expect(classifyPlayFrameRate(9)).toContain('host frame starvation');
  expect(classifyPlayFrameRate(10)).toBeUndefined();
  expect(classifyPlayFrameRate(undefined)).toBeUndefined();
  expect(classifyPlayFrameRate(undefined, true)).toContain('host frame rate could not be measured');
  expect(classifyPlayFrameRate(undefined, true, true)).toBeUndefined();
  expect(classifyPlayFrameRate(0, false, true)).toBeUndefined();
});

/* Animation frames every `everyMs`, on fake timers, like a renderer at that cadence. */
function frames(everyMs: number) {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) =>
    setTimeout(() => callback(performance.now()), everyMs),
  );
}

it('meets the frame budget as soon as two frames land close together', async () => {
  frames(16);
  const budget = waitForFrameBudget([20_000, 1_000]);
  await vi.advanceTimersByTimeAsync(40);
  await expect(budget).resolves.toEqual({ met: true, gaps: [16] });
});

// Open-Games #1493: software WebKit drawing backdrop-filter fired a frame about every 9.7 s, so no tap could settle.
it('reports the frame gaps when the renderer starves', async () => {
  frames(9_700);
  const budget = waitForFrameBudget([20_000, 1_000]);
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(budget).resolves.toEqual({ met: false, gaps: [9_700, 600] });
});

it('counts the whole wait as one gap when no frame arrives', async () => {
  frames(60_000);
  const budget = waitForFrameBudget([20_000, 1_000]);
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(budget).resolves.toEqual({ met: false, gaps: [20_000] });
});
