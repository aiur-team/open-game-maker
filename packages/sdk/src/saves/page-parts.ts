import { paintScale } from './filter-margin.js';
import type { Bounds } from './report-frame-worker.js';

/** Where a pseudo-element in the normal flow of its owner can paint, such as a badge in a flex row: the owner, all it
 * holds and what overflows it. Undefined for one that is out of the flow or has no size of its own. */
export function inFlowBounds(owner: Element, pseudo: CSSStyleDeclaration): Bounds | undefined {
  const sized = [pseudo.width, pseudo.height].every((value) => /^\d+(?:\.\d+)?px$/u.test(value));
  if (pseudo.position !== 'static' || (pseudo.cssFloat && pseudo.cssFloat !== 'none') || !sized) return undefined;
  const scale = paintScale(owner);
  if (scale === undefined) return undefined;
  const rects = [owner, ...Array.from(owner.children)].map((element) => element.getBoundingClientRect());
  const own = rects[0]!;
  return {
    left: Math.min(...rects.map((rect) => rect.left)),
    top: Math.min(...rects.map((rect) => rect.top)),
    right: Math.max(own.left + owner.scrollWidth * scale, ...rects.map((rect) => rect.right)),
    bottom: Math.max(own.top + owner.scrollHeight * scale, ...rects.map((rect) => rect.bottom)),
  };
}

/** The four sides of an empty box that paints only its border and what is around it, such as the frame of a board: its
 * inside stays visible. Undefined for a box that may paint inside. `margin` is how far it paints outside. */
export function frameSides(node: Element, style: CSSStyleDeclaration, margin: number): Bounds[] | undefined {
  const px = (value: string) => (/^\d+(?:\.\d+)?px$/u.test(value) ? Number.parseFloat(value) : Number.NaN);
  if (
    !/^(DIV|SPAN)$/u.test(node.tagName) ||
    !/^(transparent|rgba\(0, 0, 0, 0\))$/u.test(style.backgroundColor) ||
    [style.backgroundImage, style.borderImageSource, style.outlineStyle].some((value) => value !== 'none') ||
    /\binset\b/u.test(style.boxShadow) ||
    paintScale(node) !== 1
  )
    return undefined;
  /* A rounded border reaches into the corner of the inside by 1 - 1/sqrt(2) of its radius. */
  const corner =
    0.3 *
    Math.max(
      px(style.borderTopLeftRadius),
      px(style.borderTopRightRadius),
      px(style.borderBottomLeftRadius),
      px(style.borderBottomRightRadius),
    );
  const [top, right, bottom, left] = [
    style.borderTopWidth,
    style.borderRightWidth,
    style.borderBottomWidth,
    style.borderLeftWidth,
  ].map((width) => px(width) + corner) as [number, number, number, number];
  if (!Number.isFinite(top + right + bottom + left)) return undefined;
  const box = node.getBoundingClientRect();
  const outer = {
    left: box.left - margin,
    top: box.top - margin,
    right: box.right + margin,
    bottom: box.bottom + margin,
  };
  return [
    { ...outer, bottom: box.top + top },
    { ...outer, top: box.bottom - bottom },
    { ...outer, right: box.left + left },
    { ...outer, left: box.right - right },
  ];
}

/** Whether a canvas that keeps its proportions fills its box anyway, as the box has the same ones. */
export function keepsProportions(canvas: HTMLCanvasElement, style: CSSStyleDeclaration): boolean {
  if (!/^(contain|cover)$/u.test(style.objectFit) || !canvas.width || !canvas.height) return false;
  const { clientWidth, clientHeight } = canvas;
  return Math.abs(clientHeight - (clientWidth * canvas.height) / canvas.width) <= 1;
}

/** Whether a transform only shifts and resizes, so its box on the page still says where every pixel lies. */
export function staysUpright(style: CSSStyleDeclaration): boolean {
  if (style.rotate && style.rotate !== 'none') return false;
  const factors = !style.scale || style.scale === 'none' ? [] : style.scale.split(/\s+/u).map(Number);
  if (factors.length > 2 || factors.some((factor) => !(factor > 0))) return false;
  const matrix = /^matrix\(([^)]+)\)$/u.exec(style.transform)?.[1]?.split(',').map(Number);
  if (!matrix) return !style.transform || style.transform === 'none';
  return matrix[0]! > 0 && matrix[1] === 0 && matrix[2] === 0 && matrix[3]! > 0;
}
