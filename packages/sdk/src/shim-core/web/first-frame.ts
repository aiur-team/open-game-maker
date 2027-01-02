/** Observe a visible WebGL frame, drawn or copied with `blitFramebuffer`; optionally report later draws until disposed. */
export function observeFirstFrame(
  onFrame: () => void,
  options: { canvas?: HTMLCanvasElement; onDraw?(): void } = {},
): () => void {
  const restorers: Array<() => void> = [];
  let observed = false;
  let disposed = false;
  let drawPending = false;
  let draws = 0;
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!ctor) continue;
    for (const { name, countIndex, instanceIndex } of [
      { name: 'drawArrays', countIndex: 2 },
      { name: 'drawElements', countIndex: 1 },
      { name: 'drawArraysInstanced', countIndex: 2, instanceIndex: 3 },
      { name: 'drawElementsInstanced', countIndex: 1, instanceIndex: 4 },
      { name: 'drawRangeElements', countIndex: 3 },
      { name: 'blitFramebuffer', countIndex: 8 },
    ]) {
      const proto = ctor.prototype;
      if (!Object.prototype.hasOwnProperty.call(proto, name)) continue;
      const original = Reflect.get(proto, name) as (...args: number[]) => void;
      const wrapped = function (this: WebGLRenderingContext, ...args: number[]) {
        const blit = name === 'blitFramebuffer';
        if (blit && !observed && (draws + 1) % 8 === 0) clearShownCanvas(this);
        original.apply(this, args);
        // A copy counts when its mask includes the colours.
        const count = blit ? args[countIndex]! & this.COLOR_BUFFER_BIT : args[countIndex];
        const instances = instanceIndex === undefined ? 1 : args[instanceIndex];
        if (disposed || !count || count < 0 || !instances || instances < 0 || (observed && drawPending)) return;
        const canvas = this.canvas;
        if (
          !(canvas instanceof HTMLCanvasElement) ||
          !canvas.isConnected ||
          (options.canvas && options.canvas !== canvas)
        )
          return;
        if (this.getParameter(this.FRAMEBUFFER_BINDING) !== null) return;
        if (observed) {
          if (options.onDraw && !drawPending) {
            drawPending = true;
            queueMicrotask(() => {
              drawPending = false;
              if (!disposed) options.onDraw?.();
            });
          }
          return;
        }
        const bounds = canvas.getBoundingClientRect();
        if (
          bounds.width <= 0 ||
          bounds.height <= 0 ||
          bounds.right <= 0 ||
          bounds.bottom <= 0 ||
          bounds.left >= innerWidth ||
          bounds.top >= innerHeight
        )
          return;
        for (let node: HTMLElement | null = canvas; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.visibility !== 'visible' || Number(style.opacity) <= 0) return;
        }
        // Sample only every eighth draw until visible content arrives, limiting
        // GPU readbacks during startup. A uniform black boot frame is not ready.
        if (++draws % 8 !== 0 || !(blit ? readCanvas(this, () => hasVisibleContent(this)) : hasVisibleContent(this)))
          return;
        observed = true;
        if (!options.onDraw) dispose();
        queueMicrotask(onFrame);
      };
      Object.defineProperty(proto, name, { configurable: true, writable: true, value: wrapped });
      restorers.push(() => {
        if (Reflect.get(proto, name) === wrapped)
          Object.defineProperty(proto, name, { configurable: true, writable: true, value: original });
      });
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const restore of restorers) restore();
  }
  return dispose;
}

/** Read the canvas into an array: not the source a copy leaves bound, nor into a bound pack buffer. Put both back. */
function readCanvas<T>(context: WebGLRenderingContext, read: () => T): T {
  const gl = context as WebGL2RenderingContext;
  const source = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const packing = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  if (packing) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  try {
    return read();
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
    if (packing) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packing);
  }
}

/**
 * Chromium clears a canvas it has shown at the next draw or read, but not at a copy. A read after the copy would then
 * erase the picture, so read one pixel before it.
 */
function clearShownCanvas(gl: WebGLRenderingContext): void {
  if (gl.getParameter(gl.FRAMEBUFFER_BINDING) !== null) return;
  readCanvas(gl, () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)));
}

function hasVisibleContent(gl: WebGLRenderingContext): boolean {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  if (width < 1 || height < 1) return false;
  const pixel = new Uint8Array(4);
  let first: number[] | undefined;
  for (const y of [1, 3, 5]) {
    for (const x of [1, 3, 5]) {
      gl.readPixels(
        Math.floor(((width - 1) * x) / 6),
        Math.floor(((height - 1) * y) / 6),
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixel,
      );
      if (!first) first = [pixel[0]!, pixel[1]!, pixel[2]!];
      else if (first.some((channel, index) => Math.abs(channel - pixel[index]!) >= 12)) return true;
    }
  }
  return false;
}
