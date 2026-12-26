import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureSaveThumbnail, createSaveThumbnailCache, snapshotReportFrame } from './thumbnail.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('save thumbnail', () => {
  it('captures a drawn layer beneath a larger transparent overlay', () => {
    const nativeStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      pseudo ? ({ content: 'none' } as CSSStyleDeclaration) : nativeStyle(element),
    );
    const source = document.createElement('canvas');
    source.width = 390;
    source.height = 844;
    const overlay = document.createElement('canvas');
    overlay.width = 780;
    overlay.height = 1688;
    document.body.append(source, overlay);
    for (const canvas of [source, overlay]) {
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 390,
        bottom: 844,
        width: 390,
        height: 844,
      } as DOMRect);
    }
    let drawn: HTMLCanvasElement | undefined;
    const outputDraw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return {
        fillRect: vi.fn(),
        drawImage: (image: HTMLCanvasElement) => {
          drawn = image;
          outputDraw(image);
        },
        getImageData: () => ({ data: new Uint8ClampedArray(drawn === source ? [1, 2, 3, 255] : [0, 0, 0, 0]) }),
      } as unknown as CanvasRenderingContext2D;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,YWJj');
    expect(captureSaveThumbnail()).toBe('data:image/webp;base64,YWJj');
    expect(outputDraw.mock.calls[0]?.[0]).toBe(source);
    expect(outputDraw.mock.calls[2]?.[0]).toBe(overlay);
    expect(outputDraw).toHaveBeenCalledTimes(3);
  });

  it('captures a report frame even when main-thread canvas readback is blocked', async () => {
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100));
    const readback = vi.fn(() => {
      throw new Error('Canvas readback is blocked on the game thread');
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      getImageData: readback,
    } as unknown as CanvasRenderingContext2D);
    const nativeStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      pseudo ? ({ content: 'none' } as CSSStyleDeclaration) : nativeStyle(element),
    );
    class Bitmap {
      close = vi.fn();
    }
    const worker = {
      onmessage: undefined as ((event: MessageEvent) => void) | undefined,
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    const source = new Bitmap();
    const masked = new Bitmap();
    const createBitmap = vi.fn().mockResolvedValue(source);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('Worker', function () {
      return worker;
    });
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', createBitmap);
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, { createObjectURL: () => 'blob:report', revokeObjectURL }),
    );

    const walk = vi.spyOn(document, 'querySelectorAll');
    const received = vi.fn();
    const pending = snapshotReportFrame().then(received);
    expect(createBitmap).toHaveBeenCalledExactlyOnceWith(canvas);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
    expect(worker.postMessage.mock.calls[0]?.[1]).toEqual([source]);
    expect(received).not.toHaveBeenCalled();
    expect(readback).not.toHaveBeenCalled();

    worker.onmessage?.(new MessageEvent('message', { data: masked }));
    await pending;
    expect(received).toHaveBeenCalledExactlyOnceWith(masked);
    expect(walk.mock.calls.filter(([selector]) => selector === 'canvas')).toHaveLength(1);
    expect(masked.close).not.toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled(); // One compositor serves every still (#4335).
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it('keeps masked thumbnail-sized report history without OffscreenCanvas', async () => {
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 180));
    const nativeStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
      pseudo ? ({ content: 'none' } as CSSStyleDeclaration) : nativeStyle(element),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray([255, 0, 0, 255]) }),
    } as unknown as CanvasRenderingContext2D);
    const frame = { close: vi.fn() };
    const createBitmap = vi.fn<(source: HTMLCanvasElement) => Promise<typeof frame>>().mockResolvedValue(frame);
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('OffscreenCanvas', undefined);
    vi.stubGlobal('createImageBitmap', createBitmap);

    expect(await snapshotReportFrame()).toBe(frame);
    expect(createBitmap).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ width: 160, height: 90 }));
  });

  it('samples after frame callbacks, throttles capture, and stops on disposal', async () => {
    let frame!: () => void;
    let time = 0;
    let pixels = 'before';
    const stop = vi.fn();
    const capture = vi.fn(() => pixels);
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return stop;
      },
      capture,
      now: () => time,
    });
    frame();
    pixels = 'after';
    await Promise.resolve();
    expect(cache.current()).toBe('after');
    frame();
    await Promise.resolve();
    expect(capture).toHaveBeenCalledTimes(1);
    time = 2_000;
    frame();
    cache.dispose();
    await Promise.resolve();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not sample a queued frame after pause', async () => {
    let frame!: () => void;
    const capture = vi.fn(() => 'incomplete-hud');
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return () => undefined;
      },
      capture,
      now: () => 0,
    });
    frame();
    cache.pause();
    await Promise.resolve();
    expect(capture).not.toHaveBeenCalled();
    expect(cache.atOffset(0)).toBeUndefined();
    cache.dispose();
  });

  it('keeps recent stills for the bug report offsets', async () => {
    let frame!: () => void;
    let time = 0;
    let image = 'still-0';
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return () => undefined;
      },
      capture: () => image,
      now: () => time,
    });

    for (time = 0; time <= 10_000; time += 1_000) {
      image = `still-${time}`;
      frame();
      await Promise.resolve();
    }
    time = 10_000;

    expect(cache.atOffset(0)).toEqual({ at: 10_000, image: 'still-10000' });
    expect(cache.atOffset(5_000)).toEqual({ at: 5_000, image: 'still-5000' });
    expect(cache.atOffset(10_000)).toEqual({ at: 0, image: 'still-0' });
    cache.dispose();
  });

  it('timestamps successful captures and keeps a margin for missed samples', async () => {
    let frame!: () => void;
    let time = 0;
    let sequence = 0;
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return () => undefined;
      },
      capture: () => {
        time += 100;
        return `still-${sequence++}`;
      },
      now: () => time,
    });

    for (let sample = 0; sample < 15; sample += 1) {
      frame();
      await Promise.resolve();
      time += 1_000;
    }

    expect(cache.atOffset(0)).toEqual({ at: 15_500, image: 'still-14' });
    expect(cache.atOffset(10_000)).toEqual({ at: 5_600, image: 'still-5' });
    cache.dispose();
  });

  it('freezes gameplay history at pause and rejects expired samples while running', async () => {
    let frame!: () => void;
    let time = 0;
    let image = 'still-0';
    const capture = vi.fn(() => image);
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return () => undefined;
      },
      capture,
      now: () => time,
    });

    for (time = 0; time <= 10_000; time += 1_000) {
      image = `still-${time}`;
      frame();
      await Promise.resolve();
    }
    time = 10_000;
    image = 'paused-frame';
    cache.pause();
    time = 30_000;
    frame();

    expect(cache.atOffset(0)).toEqual({ at: 10_000, image: 'still-10000' });
    expect(capture).toHaveBeenCalledTimes(11);
    expect(cache.atOffset(5_000)).toEqual({ at: 5_000, image: 'still-5000' });
    expect(cache.atOffset(10_000)).toEqual({ at: 0, image: 'still-0' });
    cache.resume();
    expect(cache.atOffset(0)).toBeUndefined();
    cache.dispose();
  });

  it('does not resample or relabel an older frame on pause', async () => {
    let frame!: () => void;
    let time = 0;
    let paused = false;
    const cache = createSaveThumbnailCache({
      onFrame: (callback) => {
        frame = callback;
        return () => undefined;
      },
      capture: () => (paused ? 'incomplete-hud' : `still-${time}`),
      now: () => time,
    });

    for (time = 0; time <= 3_000; time += 1_000) {
      frame();
      await Promise.resolve();
    }
    time = 5_000;
    paused = true;
    cache.pause();

    expect(cache.atOffset(0)).toEqual({ at: 3_000, image: 'still-3000' });
    cache.dispose();
  });
});
