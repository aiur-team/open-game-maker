import { afterEach, describe, expect, it, vi } from 'vitest';

import { frameBucket, frameDeviceKind, startFrameTimer } from './frame-timing';

const UA = {
  ipadOs:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  oldIpad: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};

afterEach(() => {
  vi.useRealTimers();
});

describe('frameBucket', () => {
  it('puts each frame in the first bucket whose upper limit it does not pass', () => {
    const cases: [number, number][] = [
      [0, 0],
      [16.7, 0],
      [17, 0],
      [17.01, 1],
      [25, 1],
      [33.4, 2],
      [34, 2],
      [50, 3],
      [99.9, 4],
      [100, 4],
      [100.1, 5],
      [5_000, 5],
    ];
    for (const [ms, bucket] of cases) expect([ms, frameBucket(ms)]).toEqual([ms, bucket]);
  });
});

describe('frameDeviceKind', () => {
  it('tells an iPad that reports a Mac user agent by its touch screen', () => {
    expect(frameDeviceKind(UA.ipadOs, 5)).toBe('ipad');
    expect(frameDeviceKind(UA.ipadOs, 0)).toBe('computer');
    expect(frameDeviceKind(UA.oldIpad, 5)).toBe('ipad');
    expect(frameDeviceKind(UA.iphone, 5)).toBe('iphone');
    expect(frameDeviceKind(UA.android, 5)).toBe('android');
    expect(frameDeviceKind(UA.windows, 10)).toBe('computer');
  });
});

describe('startFrameTimer', () => {
  it('counts animation-frame gaps into buckets, keeps the worst, and starts over after a take', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const timer = startFrameTimer();
    expect(timer.take()).toBeUndefined();
    vi.advanceTimersByTime(16 * 61);
    const smooth = timer.take();
    expect(smooth?.buckets.reduce((total, count) => total + count, 0)).toBeGreaterThan(50);
    expect(smooth?.buckets.slice(1)).toEqual([0, 0, 0, 0, 0]);
    expect(smooth?.worstMs).toBeLessThanOrEqual(17);
    expect(timer.take()).toBeUndefined();
    timer.stop();
    vi.advanceTimersByTime(1_000);
    expect(timer.take()).toBeUndefined();
  });

  it('stops asking for frames while paused or hidden, and does not count the gap after', () => {
    let pending: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      pending = callback;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => (pending = undefined));
    const visibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const frame = (now: number) => {
      const callback = pending;
      pending = undefined;
      callback?.(now);
    };
    const timer = startFrameTimer();
    frame(0);
    frame(16);
    timer.setPaused(true);
    expect(pending).toBeUndefined();
    timer.setPaused(false);
    frame(60_000);
    frame(60_016);
    visibility('hidden');
    expect(pending).toBeUndefined();
    visibility('visible');
    frame(90_000);
    frame(90_040);
    expect(timer.take()).toEqual({ buckets: [2, 0, 0, 1, 0, 0], worstMs: 40 });
    timer.stop();
    expect(pending).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
