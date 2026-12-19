import type { MenuRenderer } from './renderer.js';

export type MenuDirection = 'up' | 'down' | 'left' | 'right';

/** The closest item in that direction; list order when there is no layout (a headless DOM). */
export function nearest<Item>(
  from: Item,
  items: Item[],
  direction: MenuDirection,
  renderer: MenuRenderer<Item>,
): Item | undefined {
  const origin = renderer.center(from);
  const others = items.filter((item) => item !== from);
  if (origin.empty && others.every((item) => renderer.center(item).empty)) {
    const index = items.indexOf(from);
    return items[direction === 'down' || direction === 'right' ? index + 1 : index - 1];
  }
  let best: Item | undefined;
  let bestScore = Infinity;
  for (const item of others) {
    const point = renderer.center(item);
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const along = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
    const across = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (along <= 0) continue;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

/** A choice screen steps left and right through every item in order, wrapping past either end. */
export function step<Item>(from: Item, items: Item[], direction: MenuDirection): Item | undefined {
  if (direction !== 'left' && direction !== 'right') return undefined;
  const index = items.indexOf(from);
  return items[(index + (direction === 'right' ? 1 : items.length - 1)) % items.length];
}
