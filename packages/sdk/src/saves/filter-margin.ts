/** Bound the scale of painted effects through each ancestor transform. */
export function paintScale(node: Element): number | undefined {
  let scale = 1;
  for (let parent: Element | null = node; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.transform && style.transform !== 'none') {
      try {
        const matrix = new DOMMatrixReadOnly(style.transform);
        if (!matrix.is2D) return undefined;
        scale *= Math.max(1, Math.abs(matrix.a) + Math.abs(matrix.c), Math.abs(matrix.b) + Math.abs(matrix.d));
      } catch {
        return undefined;
      }
    }
    if (style.scale && style.scale !== 'none') {
      const factors = style.scale.split(/\s+/u).map(Number);
      if (factors.some((factor) => !Number.isFinite(factor))) return undefined;
      scale *= Math.max(1, ...factors.map(Math.abs));
    }
    if (style.rotate && style.rotate !== 'none') scale *= 2;
    const zoom = style.getPropertyValue('zoom');
    if (zoom && zoom !== 'normal') {
      const factor = Number(zoom);
      if (!Number.isFinite(factor)) return undefined;
      scale *= Math.max(1, factor);
    }
  }
  return Number.isFinite(scale) ? scale : undefined;
}

const COLOUR_ONLY = /^(brightness|contrast|grayscale|hue-rotate|invert|opacity|saturate|sepia)$/u;
const FILTER = /([a-z-]+)\(((?:[^()]|\([^()]*\))*)\)/giu;

/**
 * How far a computed CSS filter can paint outside what it is applied to; undefined when that is not known, such as for
 * url(). Colour-only functions stay inside. The blur of blur() and drop-shadow() is a standard deviation: the browser
 * paints up to three of it. Each function works on the result of the one before, so their reaches add up.
 */
export function filterReach(filter: string | undefined): number | undefined {
  if (!filter || filter === 'none') return 0;
  if (filter.replace(FILTER, '').trim()) return undefined;
  let reach = 0;
  for (const [, name, value] of filter.matchAll(FILTER)) {
    if (COLOUR_ONLY.test(name!)) continue;
    const lengths = Array.from(
      value!.replace(/[a-z-]+\([^()]*\)/giu, '').matchAll(/(-?[\d.]+(?:e[+-]?\d+)?)px/giu),
      (match) => Math.abs(Number(match[1])),
    );
    if (name === 'blur' && lengths.length === 1) reach += 3 * lengths[0]!;
    else if (name === 'drop-shadow' && (lengths.length === 2 || lengths.length === 3))
      reach += lengths[0]! + lengths[1]! + 3 * (lengths[2] ?? 0);
    else return undefined;
  }
  return Number.isFinite(reach) ? reach : undefined;
}

/** How far the filters of an element and its ancestors can paint it outside its box: each applies to its whole subtree. */
export function filterMargin(node: Element): number | undefined {
  let margin = 0;
  for (let parent: Element | null = node; parent; parent = parent.parentElement) {
    const reach = filterReach(getComputedStyle(parent).filter);
    const scale = reach ? paintScale(parent) : 1;
    if (reach === undefined || scale === undefined) return undefined;
    margin += reach * scale;
  }
  return margin;
}

/** Whether a filter of its own or of an ancestor changes how an element looks. */
export function isFiltered(node: Element): boolean {
  for (let parent: Element | null = node; parent; parent = parent.parentElement) {
    const { filter } = getComputedStyle(parent);
    if (filter && filter !== 'none') return true;
  }
  return false;
}
