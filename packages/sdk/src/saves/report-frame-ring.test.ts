import { describe, expect, it, vi } from 'vitest';
import { createReportFrameRing } from './report-frame-ring.js';

describe('report frame ring', () => {
  it('samples every five seconds and closes evicted and disposed frames', async () => {
    let frame = () => {};
    let now = 0;
    const images = Array.from({ length: 5 }, () => ({ close: vi.fn() }) as unknown as ImageBitmap);
    const snapshot = vi.fn().mockImplementation(() => Promise.resolve(images[snapshot.mock.calls.length - 1]));
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        frame = fn;
        return () => {};
      },
      snapshot,
      now: () => now,
    });
    for (const [slot, time] of [0, 5_000, 10_000, 15_000, 20_000].entries()) {
      now = time;
      frame();
      await vi.waitFor(() => expect(ring.atOffset(0)?.image).toBe(images[slot]));
      await Promise.resolve();
    }
    // The fourth still costs the game nothing more: still one snapshot every five seconds.
    expect(snapshot).toHaveBeenCalledTimes(5);
    expect(images[0]!.close).toHaveBeenCalledOnce();
    ring.dispose();
    for (const image of images) expect(image.close).toHaveBeenCalledOnce();
  });

  it('closes an in-flight bitmap when disposed', async () => {
    let onFrame = () => {};
    let resolve!: (image: ImageBitmap) => void;
    const image = { close: vi.fn() } as unknown as ImageBitmap;
    const stop = vi.fn();
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        onFrame = fn;
        return stop;
      },
      snapshot: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    onFrame();
    await Promise.resolve();
    ring.dispose();
    ring.dispose();
    resolve(image);
    await vi.waitFor(() => expect(image.close).toHaveBeenCalledOnce());
    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not throw into the game loop when snapshot creation fails', async () => {
    let onFrame = () => {};
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        onFrame = fn;
        return () => {};
      },
      snapshot: () => {
        throw new Error('capture failed');
      },
    });
    expect(onFrame).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(ring.atOffset(0)).toBeUndefined();
    ring.dispose();
  });

  it('retains a pre-freeze snapshot that finishes after the ring is paused', async () => {
    let onFrame = () => {};
    let now = 0;
    const image = { close: vi.fn() } as unknown as ImageBitmap;
    const next = { close: vi.fn() } as unknown as ImageBitmap;
    let finish!: (image: ImageBitmap) => void;
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        onFrame = fn;
        return () => {};
      },
      snapshot: vi
        .fn()
        .mockResolvedValueOnce(image)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        ),
      now: () => now,
    });
    onFrame();
    await vi.waitFor(() => expect(ring.atOffset(0)?.image).toBe(image));
    await Promise.resolve();
    now = 5_000;
    onFrame();
    await Promise.resolve();
    now = 5_100;
    ring.pause();
    const settled = ring.settled();
    finish(next);
    await settled;
    expect(ring.atOffset(0)?.image).toBe(next);
    expect(ring.atOffset(5_000)?.image).toBe(image);
    ring.dispose();
  });

  it('returns different historical samples between five-second boundaries', async () => {
    let onFrame = () => {};
    let now = 0;
    const images = Array.from({ length: 4 }, () => ({ close: vi.fn() }) as unknown as ImageBitmap);
    let index = 0;
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        onFrame = fn;
        return () => {};
      },
      snapshot: async () => images[index++],
      now: () => now,
    });
    for (const [slot, time] of [0, 5_000, 10_000, 15_000].entries()) {
      now = time;
      onFrame();
      await vi.waitFor(() => expect(ring.atOffset(0)?.image).toBe(images[slot]));
      await Promise.resolve();
    }
    now = 19_999;
    expect(ring.atOffset(0)?.image).toBe(images[3]);
    expect(ring.atOffset(5_000)?.image).toBe(images[2]);
    expect(ring.atOffset(10_000)?.image).toBe(images[1]);
    expect(ring.atOffset(15_000)?.image).toBe(images[0]);
    ring.dispose();
  });

  it('keeps distinct recent images when rendering delays the next sample', async () => {
    let onFrame = () => {};
    let now = 0;
    const images = Array.from({ length: 4 }, () => ({ close: vi.fn() }) as unknown as ImageBitmap);
    let index = 0;
    const ring = createReportFrameRing({
      onFrame: (fn) => {
        onFrame = fn;
        return () => {};
      },
      snapshot: async () => images[index++],
      now: () => now,
    });
    for (const [slot, time] of [0, 5_100, 10_200, 15_300].entries()) {
      now = time;
      onFrame();
      await vi.waitFor(() => expect(ring.atOffset(0)?.image).toBe(images[slot]));
      await Promise.resolve();
    }
    now = 20_400;
    ring.pause();
    expect(ring.atOffset(0)?.image).toBe(images[3]);
    expect(ring.atOffset(5_000)?.image).toBe(images[2]);
    expect(ring.atOffset(10_000)?.image).toBe(images[1]);
    expect(ring.atOffset(15_000)?.image).toBe(images[0]);
    ring.dispose();
  });

  it('closes a late snapshot after the frozen ring has timed out', async () => {
    vi.useFakeTimers();
    try {
      let onFrame = () => {};
      let finish!: (image: ImageBitmap) => void;
      const late = { close: vi.fn() } as unknown as ImageBitmap;
      const ring = createReportFrameRing({
        onFrame: (fn) => {
          onFrame = fn;
          return () => {};
        },
        snapshot: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
        now: () => 0,
      });
      onFrame();
      await Promise.resolve();
      ring.pause();
      const settled = ring.settled();
      await vi.advanceTimersByTimeAsync(2_000);
      await settled;
      finish(late);
      await Promise.resolve();
      await Promise.resolve();
      expect(late.close).toHaveBeenCalledOnce();
      expect(ring.atOffset(0)).toBeUndefined();
      ring.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
