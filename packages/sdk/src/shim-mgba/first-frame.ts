/** Observe a visible, non-uniform WebGL frame, then restore the renderer methods. */
export function observeFirstFrame(onFrame: () => void): () => void {
  const restorers: Array<() => void> = [];
  let observed = false;
  let draws = 0;
  for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!ctor) continue;
    for (const name of ['drawArrays', 'drawElements'] as const) {
      const proto = ctor.prototype;
      if (!Object.prototype.hasOwnProperty.call(proto, name)) continue;
      const original = proto[name] as (...args: number[]) => void;
      const wrapped = function (this: WebGLRenderingContext, ...args: number[]) {
        original.apply(this, args);
        const count = name === 'drawArrays' ? args[2] : args[1];
        if (observed || !count || count < 0 || this.getParameter(this.FRAMEBUFFER_BINDING) !== null) return;
        const canvas = this.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) return;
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
        dispose();
        queueMicrotask(onFrame);
      };
      Object.defineProperty(proto, name, { configurable: true, writable: true, value: wrapped });
      restorers.push(() => {
        if (proto[name] === wrapped)
          Object.defineProperty(proto, name, { configurable: true, writable: true, value: original });
      });
    }
  }
  function dispose() {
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
