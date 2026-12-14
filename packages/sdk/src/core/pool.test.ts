import { describe, expect, it } from 'vitest';

import { createPool } from './pool.js';

type Spark = { id: number; visible: boolean };

const sparks = (whenFull?: 'refuse' | 'recycle') => {
  let made = 0;
  const pool = createPool<Spark>({
    size: 2,
    create: () => ({ id: made++, visible: true }),
    reset: (spark) => {
      spark.visible = true;
    },
    park: (spark) => {
      spark.visible = false;
    },
    ...(whenFull ? { whenFull } : {}),
  });
  return { pool, made: () => made };
};

describe('createPool', () => {
  it('makes every item up front, parked, and never more', () => {
    const { pool, made } = sparks();
    expect(made()).toBe(2);
    expect(pool.acquire()!.visible).toBe(true);
    pool.acquire();
    pool.acquire();
    expect(made()).toBe(2);
  });

  it('refuses past the cap by default, and reuses released items', () => {
    const { pool } = sparks();
    const a = pool.acquire()!;
    pool.acquire();
    expect(pool.acquire()).toBeNull();
    pool.release(a);
    expect(a.visible).toBe(false);
    expect(pool.acquire()).toBe(a);
  });

  it('recycles the oldest live item when full', () => {
    const { pool } = sparks('recycle');
    const a = pool.acquire()!;
    const b = pool.acquire()!;
    expect(pool.acquire()).toBe(a);
    expect([...pool.live]).toEqual([b, a]);
  });

  it('ignores a double release and releases everything at once', () => {
    const { pool } = sparks();
    const a = pool.acquire()!;
    pool.release(a);
    pool.release(a);
    pool.acquire();
    pool.acquire();
    expect(pool.acquire()).toBeNull();
    pool.releaseAll();
    expect(pool.live.size).toBe(0);
    expect(pool.acquire()).not.toBeNull();
  });

  it('rejects a size that is not a positive integer', () => {
    expect(() => createPool({ size: 0, create: () => ({}) })).toThrow(RangeError);
  });
});
