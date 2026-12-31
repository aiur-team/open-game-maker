/** Whether the painting order of a canvas hangs on an ancestor without a z-index. A canvas, or a container around it, that
 * is positioned has its own place in the order, so ancestors further out no longer matter. */
export function hasAmbiguousAncestor(canvas: HTMLCanvasElement): boolean {
  let placed = isPositioned(getComputedStyle(canvas));
  for (let node = canvas.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const parentDisplay = node.parentElement ? getComputedStyle(node.parentElement).display : '';
    const positioned = /^(relative|absolute)$/u.test(style.position);
    const inRow = /^(inline-)?(flex|grid)$/u.test(parentDisplay);
    if (!placed && (positioned || inRow) && (!style.zIndex || style.zIndex === 'auto')) return true;
    const stacks =
      ((positioned || inRow) && style.zIndex && style.zIndex !== 'auto') || /^(fixed|sticky)$/u.test(style.position);
    if (stacks) placed = isPositioned(style);
  }
  return false;
}

const isPositioned = (style: CSSStyleDeclaration) => Boolean(style.position) && style.position !== 'static';
