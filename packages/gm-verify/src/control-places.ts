/** A button the host drew for one control set, in page pixels. */
export interface PlacedButton {
  action: string;
  rect: { left: number; top: number; width: number; height: number };
}

/** Two buttons share a spot when their overlap covers this much of the smaller one. */
export const SHARED_SPOT = 0.3;

const overlap = (a: PlacedButton['rect'], b: PlacedButton['rect']): number => {
  const across = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const down = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return (across * down) / Math.min(a.width * a.height, b.width * b.height);
};

/**
 * Spots on screen that two control sets give to different actions, measured from the drawn buttons: a player tapping
 * in a hurry as the set changes would press the other one (#4927). Catches what place names cannot, such as an edge
 * row under a diamond.
 */
export function sharedControlSpots(sets: Record<string, PlacedButton[]>): string[] {
  const names = Object.keys(sets);
  const found: string[] = [];
  names.forEach((first, index) => {
    for (const second of names.slice(index + 1))
      for (const a of sets[first]!)
        for (const b of sets[second]!) {
          const share = a.action === b.action || !a.rect.width || !b.rect.width ? 0 : overlap(a.rect, b.rect);
          if (share >= SHARED_SPOT)
            found.push(
              `${a.action} in ${first} and ${b.action} in ${second} share a spot (${Math.round(share * 100)}%)`,
            );
        }
  });
  return found;
}
