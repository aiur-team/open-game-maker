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

it('sees a picture that reaches the canvas only through blitFramebuffer, and leaves the source bound', async () => {
  class Canvas {
    isConnected = true;
    getBoundingClientRect() {
      return { width: 240, height: 160, right: 240, bottom: 160, left: 0, top: 0 };
    }
  }
  const source = {};
  const packing = {};
  class GL {
    FRAMEBUFFER_BINDING = 1;
    READ_FRAMEBUFFER_BINDING = 2;
    READ_FRAMEBUFFER = 3;
    PIXEL_PACK_BUFFER_BINDING = 4;
    PIXEL_PACK_BUFFER = 5;
    COLOR_BUFFER_BIT = 0x4000;
    drawingBufferWidth = 240;
    drawingBufferHeight = 160;
    canvas = new Canvas();
    target: object | null = null;
    read: object | null = source;
    pack: object | null = packing;
    shown = false;
    /** Chromium: the first read or draw after the canvas was shown clears it; a copy does not. */
    stale = false;
    erased = 0;
    copied = false;
    getParameter(name: number) {
      if (name === this.PIXEL_PACK_BUFFER_BINDING) return this.pack;
      return name === this.FRAMEBUFFER_BINDING ? this.target : this.read;
    }
    bindFramebuffer(_target: number, buffer: object | null) {
      this.read = buffer;
    }
    bindBuffer(_target: number, buffer: object | null) {
      this.pack = buffer;
    }
    readPixels(x: number, _y: number, _w: number, _h: number, _format: number, _type: number, pixel: Uint8Array) {
      // WebGL refuses to read into an array while a pack buffer is bound.
      if (this.pack) return;
      if (this.read === null && this.stale) {
        if (this.copied) this.erased += 1;
        this.stale = false;
      }
      // The source always has a picture; the canvas only once it is shown.
      pixel.set([(this.read === source || this.shown) && x > 100 ? 50 : 0, 0, 0, 255]);
    }
    blitFramebuffer(...args: number[]) {
      void args;
      this.copied = true;
    }
  }
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible', opacity: '1' }));
  vi.stubGlobal('window', { WebGLRenderingContext: undefined, WebGL2RenderingContext: GL });
  const ready = vi.fn();
  const gl = new GL();
  const original = GL.prototype.blitFramebuffer;
  observeFirstFrame(ready);
  const copy = async (mask: number) => {
    for (let i = 0; i < 8; i++) {
      Object.assign(gl, { stale: true, copied: false });
      gl.blitFramebuffer(0, 0, 240, 160, 0, 0, 240, 160, mask, 0x2600);
    }
    await Promise.resolve();
  };
  await copy(gl.COLOR_BUFFER_BIT);
  expect(ready).not.toHaveBeenCalled();
  expect(gl.read).toBe(source);
  gl.shown = true;
  await copy(0x100);
  gl.target = {};
  await copy(gl.COLOR_BUFFER_BIT);
  expect(ready).not.toHaveBeenCalled();
  gl.target = null;
  await copy(gl.COLOR_BUFFER_BIT);
  expect(ready).toHaveBeenCalledOnce();
  expect(gl.read).toBe(source);
  expect(gl.erased).toBe(0);
  expect(gl.pack).toBe(packing);
  expect(GL.prototype.blitFramebuffer).toBe(original);
});
