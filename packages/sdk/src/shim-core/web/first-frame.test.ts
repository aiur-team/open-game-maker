import { afterEach, expect, it, vi } from 'vitest';
import { observeFirstFrame } from './first-frame.js';

afterEach(() => vi.unstubAllGlobals());

it('only reports the selected canvas and coalesces later game draws', async () => {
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
    constructor(readonly canvas: Canvas) {}
    getParameter() {
      return null;
    }
    readPixels(x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixel: Uint8Array) {
      pixel.set([x > 100 ? 50 : 0, 0, 0, 255]);
    }
    drawArrays(...args: number[]) {
      void args;
    }
    drawElements(...args: number[]) {
      void args;
    }
  }
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible', opacity: '1' }));
  vi.stubGlobal('window', { WebGLRenderingContext: GL, WebGL2RenderingContext: undefined });
  const target = new Canvas();
  const other = new GL(new Canvas());
  const game = new GL(target);
  const onFrame = vi.fn();
  const onDraw = vi.fn();
  const dispose = observeFirstFrame(onFrame, { canvas: target as unknown as HTMLCanvasElement, onDraw });
  for (let i = 0; i < 8; i++) other.drawArrays(0, 0, 3);
  await Promise.resolve();
  expect(onFrame).not.toHaveBeenCalled();
  for (let i = 0; i < 8; i++) game.drawArrays(0, 0, 3);
  await Promise.resolve();
  expect(onFrame).toHaveBeenCalledOnce();
  for (let i = 0; i < 3; i++) game.drawArrays(0, 0, 3);
  await Promise.resolve();
  expect(onDraw).toHaveBeenCalledOnce();
  dispose();
  game.drawArrays(0, 0, 3);
  await Promise.resolve();
  expect(onDraw).toHaveBeenCalledOnce();
});

it('ignores empty, offscreen and uniform draws before reporting a visible frame', async () => {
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
    binding: object | null = null;
    varied = false;
    getParameter() {
      return this.binding;
    }
    readPixels(x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixel: Uint8Array) {
      pixel.set([this.varied && x > 100 ? 50 : 0, 0, 0, 255]);
    }
    drawArrays(...args: number[]) {
      void args;
    }
    drawElements(...args: number[]) {
      void args;
    }
  }
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible', opacity: '1' }));
  vi.stubGlobal('window', { WebGLRenderingContext: GL, WebGL2RenderingContext: undefined });
  const original = GL.prototype.drawArrays;
  const onFrame = vi.fn();
  observeFirstFrame(onFrame);
  const gl = new GL();
  gl.drawArrays(0, 0, 0);
  gl.binding = {};
  gl.drawArrays(0, 0, 3);
  gl.binding = null;
  for (let i = 0; i < 8; i++) gl.drawArrays(0, 0, 3);
  expect(onFrame).not.toHaveBeenCalled();
  gl.varied = true;
  for (let i = 0; i < 8; i++) gl.drawElements(0, 3, 0, 0);
  await Promise.resolve();
  expect(onFrame).toHaveBeenCalledOnce();
  expect(GL.prototype.drawArrays).toBe(original);
});
