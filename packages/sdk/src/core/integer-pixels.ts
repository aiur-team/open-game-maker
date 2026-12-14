/** Fit a logical pixel grid into the canvas parent's content box in device pixels.
 * The renderer must draw at the returned integer scale after each resize; changing
 * the backing dimensions resets the canvas context. Call dispose when unmounting.
 */
export function fitIntegerPixels(
  canvas: HTMLCanvasElement,
  logical: { width: number; height: number },
  onResize?: (scale: number) => void,
): { resize: () => void; dispose: () => void } {
  if (![logical.width, logical.height].every((n) => Number.isInteger(n) && n > 0))
    throw new RangeError('logical dimensions must be positive integers');
  const parent = canvas.parentElement;
  if (!parent) throw new Error('canvas must have a parent');
  // A dedicated, sized parent provides the letterbox on both axes.
  const previousDisplay = parent.style.display;
  const previousJustify = parent.style.justifyContent;
  const previousAlign = parent.style.alignItems;
  parent.style.display = 'flex';
  parent.style.justifyContent = 'flex-start';
  parent.style.alignItems = 'flex-start';
  const previousLogicalWidth = canvas.dataset.gmLogicalWidth;
  const previousLogicalHeight = canvas.dataset.gmLogicalHeight;
  canvas.dataset.gmLogicalWidth = String(logical.width);
  canvas.dataset.gmLogicalHeight = String(logical.height);
  canvas.style.imageRendering = 'pixelated';
  const resize = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const style = getComputedStyle(parent);
    const padding = (value: string) => Number.parseFloat(value) || 0;
    const availableWidth = Math.max(0, parent.clientWidth - padding(style.paddingLeft) - padding(style.paddingRight));
    const availableHeight = Math.max(0, parent.clientHeight - padding(style.paddingTop) - padding(style.paddingBottom));
    const scale = Math.floor(
      Math.min((availableWidth * dpr) / logical.width, (availableHeight * dpr) / logical.height),
    );
    // An undersized or hidden box cannot display even one device pixel per game pixel.
    // Leave it hidden until it grows rather than silently using fractional scaling.
    canvas.style.visibility = scale < 1 ? 'hidden' : '';
    if (scale < 1) {
      onResize?.(0);
      return;
    }
    const width = logical.width * scale;
    const height = logical.height * scale;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    canvas.style.width = `${width / dpr}px`;
    canvas.style.height = `${height / dpr}px`;
    canvas.style.display = 'block';
    const left = Math.floor((availableWidth * dpr - width) / 2) / dpr;
    const top = Math.floor((availableHeight * dpr - height) / 2) / dpr;
    canvas.style.margin = `${top}px 0 0 ${left}px`;
    onResize?.(scale);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(parent);
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();
  return {
    resize,
    dispose: () => {
      observer.disconnect();
      parent.style.display = previousDisplay;
      parent.style.justifyContent = previousJustify;
      parent.style.alignItems = previousAlign;
      if (previousLogicalWidth === undefined) delete canvas.dataset.gmLogicalWidth;
      else canvas.dataset.gmLogicalWidth = previousLogicalWidth;
      if (previousLogicalHeight === undefined) delete canvas.dataset.gmLogicalHeight;
      else canvas.dataset.gmLogicalHeight = previousLogicalHeight;
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', resize);
    },
  };
}
