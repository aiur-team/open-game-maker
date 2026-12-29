import type { RefObject } from 'react';

/** Few enough that each font arrives soon on a slow connection, instead of all of them late. */
const PLACES = 4;
/** A download this slow keeps going, but no longer keeps other tiles waiting. */
const PATIENCE_MS = 10_000;

type Tile = RefObject<Element | null>;
type Waiting = { tile: Tile; start(): void };

const waiting = new Set<Waiting>();
let busy = 0;

/** Wait for a tile's turn to download its font. Call the returned function once the download ended. */
export function fontTurn(tile: Tile, signal: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const entry: Waiting = {
      tile,
      start() {
        signal.removeEventListener('abort', leave);
        const release = () => {
          clearTimeout(timer);
          if (!held) return;
          held = false;
          busy--;
          startNext();
        };
        let held = true;
        const timer = setTimeout(release, PATIENCE_MS);
        resolve(release);
      },
    };
    const leave = () => {
      waiting.delete(entry);
      reject(new DOMException('The tile is gone', 'AbortError'));
    };
    signal.addEventListener('abort', leave, { once: true });
    waiting.add(entry);
    startNext();
  });
}

function startNext(): void {
  while (busy < PLACES && waiting.size) {
    let next: Waiting | undefined;
    let nearest = Infinity;
    for (const entry of waiting) {
      const distance = distanceFromView(entry.tile.current);
      if (next && distance >= nearest) continue;
      next = entry;
      nearest = distance;
    }
    waiting.delete(next!);
    busy++;
    next!.start();
  }
}

/** Tiles in view are all equally near; the others follow by how far they are scrolled away. */
function distanceFromView(element: Element | null): number {
  if (!element) return Infinity;
  const { top, bottom } = element.getBoundingClientRect();
  const view = scrollerOf(element)?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  return Math.max(0, view.top - bottom, top - view.bottom);
}

/** The scroll area around a tile, which hides the tiles outside its own edges. */
function scrollerOf(element: Element): Element | undefined {
  for (let parent = element.parentElement; parent; parent = parent.parentElement)
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))
      return parent;
  return undefined;
}
