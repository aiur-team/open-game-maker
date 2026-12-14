export interface PoolOptions<T> {
  /** Every item is made up front, while the scene loads: the hard cap, never grown during play. */
  size: number;
  create(): T;
  /** Readies an item as it is taken (position, velocity, visible). */
  reset?(item: T): void;
  /** Parks an item as it comes back, and each new item as it is made (hide it, stop its body). */
  park?(item: T): void;
  /**
   * When every item is out: `refuse` (gameplay, such as shots that can hit) or `recycle` the oldest (cosmetic). A
   * recycled item belongs to its new holder: keep lifetimes on the item (set in `reset`), never in an outside timer
   * that would later release it for the old one.
   */
  whenFull?: 'refuse' | 'recycle';
}

export interface Pool<T> {
  readonly size: number;
  /** Items taken and not yet released, oldest first. */
  readonly live: ReadonlySet<T>;
  /** A free item, or `null` when every item is out and the pool refuses. */
  acquire(): T | null;
  release(item: T): void;
  releaseAll(): void;
}

/** A fixed-size object pool: no allocation, and so no garbage-collection hitch, while the game plays. */
export function createPool<T>(options: PoolOptions<T>): Pool<T> {
  if (!Number.isInteger(options.size) || options.size < 1) throw new RangeError('pool size must be a positive integer');
  const free = Array.from({ length: options.size }, () => {
    const item = options.create();
    options.park?.(item);
    return item;
  });
  const live = new Set<T>();
  const release = (item: T) => {
    if (!live.delete(item)) return;
    options.park?.(item);
    free.push(item);
  };
  return {
    size: options.size,
    live,
    acquire() {
      let item = free.pop();
      if (item === undefined) {
        if (options.whenFull !== 'recycle') return null;
        item = live.values().next().value as T;
        live.delete(item);
        options.park?.(item);
      }
      live.add(item);
      options.reset?.(item);
      return item;
    },
    release,
    releaseAll() {
      for (const item of [...live]) release(item);
    },
  };
}
