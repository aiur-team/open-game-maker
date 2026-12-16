import { afterEach, expect, it, vi } from 'vitest';

import { observeFirstFrame } from './first-frame.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['drawArraysInstanced', [4, 0, 3, 2]],
  ['drawElementsInstanced', [4, 3, 1, 0, 2]],
  ['drawRangeElements', [4, 0, 2, 3, 1, 0]],
] as const)('recognizes a visible frame drawn exclusively with %s', async (method, args) => {
  class Canvas {
    isConnected = true;
    getBoundingClientRect() {
      return { width: 240, height: 160, right: 240, bottom: 160, left: 0, top: 0 };
    }
  }
  class GL {
    FRAMEBUFFER_BINDING = 1;
    RGBA = 2;
    UNSIGNED_BYTE = 3;
    drawingBufferWidth = 240;
    drawingBufferHeight = 160;
    canvas = new Canvas();
    getParameter() {
      return null;
    }
    readPixels(x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixel: Uint8Array) {
      pixel.set([x > 100 ? 50 : 0, 0, 0, 255]);
    }
    drawArraysInstanced(...args: number[]) {
      void args;
    }
    drawElementsInstanced(...args: number[]) {
      void args;
    }
    drawRangeElements(...args: number[]) {
      void args;
    }
  }
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible', opacity: '1' }));
  vi.stubGlobal('window', { WebGLRenderingContext: undefined, WebGL2RenderingContext: GL });
  const ready = vi.fn();
  const dispose = observeFirstFrame(ready);
  const gl = new GL();
  for (let i = 0; i < 8; i++) gl[method](...args);
  await Promise.resolve();
  expect(ready).toHaveBeenCalledOnce();
  dispose();
});
