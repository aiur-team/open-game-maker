import { expect, it, vi } from 'vitest';
import { measureBlankFrameRate, measureRenderedFrameRate } from '../src/qa-frame-control.js';

it.each([
  [16, 62, false],
  [100, 9, false],
  [4_000, 0, false],
  [16, 62, true],
])('measures %i ms frames at %i fps (rendered: %s)', async (interval, expected, rendered) => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), interval),
  );
  const close = vi.fn();
  const goto = vi.fn();
  const browser = {
    newContext: vi.fn().mockResolvedValue({
      newPage: vi.fn().mockResolvedValue({ evaluate: (fn: () => Promise<number>) => fn(), goto }),
      close,
    }),
  };
  try {
    const measure = rendered ? measureRenderedFrameRate : measureBlankFrameRate;
    const result = measure(browser, { width: 390, height: 844 });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await result).toBe(expected);
    expect(close).toHaveBeenCalledOnce();
    expect(goto).toHaveBeenCalledTimes(rendered ? 1 : 0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each(['context creation', 'context close'])('bounds a stalled %s', async (stage) => {
  vi.useFakeTimers();
  const never = () => new Promise<never>(() => {});
  const browser = {
    newContext: vi.fn().mockImplementation(() =>
      stage === 'context creation'
        ? never()
        : Promise.resolve({
            newPage: async () => ({ evaluate: async () => 60, goto: async () => undefined }),
            close: never,
          }),
    ),
  };
  try {
    const rejection = expect(measureBlankFrameRate(browser, { width: 390, height: 844 })).rejects.toThrow(
      'Browser stopped responding',
    );
    await vi.advanceTimersByTimeAsync(12_000);
    await rejection;
  } finally {
    vi.useRealTimers();
  }
});
