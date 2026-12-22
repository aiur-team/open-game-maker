/** Observe a visible WebGL frame; optionally report later draws until disposed. */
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
    ]) {
      const proto = ctor.prototype;
      if (!Object.prototype.hasOwnProperty.call(proto, name)) continue;
      const original = Reflect.get(proto, name) as (...args: number[]) => void;
      const wrapped = function (this: WebGLRenderingContext, ...args: number[]) {
        original.apply(this, args);
        const count = args[countIndex];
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
        if (++draws % 8 !== 0 || !hasVisibleContent(this)) return;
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
