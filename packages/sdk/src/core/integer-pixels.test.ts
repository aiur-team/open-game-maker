// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitIntegerPixels } from './integer-pixels.js';

afterEach(() => vi.unstubAllGlobals());

describe('fitIntegerPixels', () => {
  it('fits device pixels, updates on resize, and disconnects', () => {
    let notify = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    const parent = document.createElement('div');
    let width = 390;
    Object.defineProperties(parent, { clientWidth: { get: () => width }, clientHeight: { value: 844 } });
    parent.style.display = 'block';
    const canvas = document.createElement('canvas');
    parent.append(canvas);
    const changed = vi.fn();
    const fit = fitIntegerPixels(canvas, { width: 320, height: 180 }, changed);
    expect(parent.style.display).toBe('flex');
    expect([canvas.width, canvas.height]).toEqual([960, 540]);
    expect(canvas.style.width).toBe('320px');
    expect(canvas.style.marginLeft).toBe('35px');
    expect(canvas.style.marginTop).toBe('332px');
    expect(canvas.dataset.gmLogicalWidth).toBe('320');
    expect(canvas.dataset.gmLogicalHeight).toBe('180');
    expect(changed).toHaveBeenLastCalledWith(3);
    width = 640;
    notify();
    expect([canvas.width, canvas.height]).toEqual([1920, 1080]);
    expect(changed).toHaveBeenLastCalledWith(6);
    width = 320;
    window.dispatchEvent(new Event('resize'));
    expect(changed).toHaveBeenLastCalledWith(3);
    width = 640;
    window.dispatchEvent(new Event('orientationchange'));
    expect(changed).toHaveBeenLastCalledWith(6);
    width = 10;
    notify();
    expect(canvas.style.visibility).toBe('hidden');
    expect(canvas.style.imageRendering).toBe('pixelated');
    expect(changed).toHaveBeenLastCalledWith(0);
    fit.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(parent.style.display).toBe('block');
    expect(canvas.dataset.gmLogicalWidth).toBeUndefined();
  });
});

it('marks an initially undersized canvas as pixel art while hiding it', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const parent = document.createElement('div');
  Object.defineProperties(parent, { clientWidth: { value: 1 }, clientHeight: { value: 1 } });
  const canvas = document.createElement('canvas');
  parent.append(canvas);
  const fit = fitIntegerPixels(canvas, { width: 320, height: 180 });
  expect(canvas.style.visibility).toBe('hidden');
  expect(canvas.style.imageRendering).toBe('pixelated');
  fit.dispose();
});
