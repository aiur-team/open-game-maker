import { describe, expect, it } from 'vitest';

import { Resync, RESYNC_TIMEOUT_MS } from './resync.js';

const copy = (tick: number) => ({ tick, scope: 'shared' as const, snapshot: { tick, state: {} } });

describe('resync hold', () => {
  it('stops at the tick it noticed on, then steps up to exactly the tick of the copy', () => {
    const resync = new Resync();
    resync.want('shared', undefined, 30, 0);
    expect(resync.holding(30, 10)).toEqual([]);
    expect(resync.holding(31, 10)).toEqual([{ scope: 'shared', seat: undefined }]);

    resync.keep(copy(34));
    expect(resync.holding(34, 20)).toEqual([]);
    expect(resync.holding(35, 20)).toHaveLength(1);
    expect(resync.due(33)).toEqual([]);
    expect(resync.due(34)).toEqual([copy(34)]);

    resync.settle('shared');
    expect(resync.holding(35, 20)).toEqual([]);
  });

  it('never holds the match for a seat that does not answer', () => {
    const resync = new Resync();
    resync.want('seat', 1, 30, 0);
    expect(resync.holding(31, RESYNC_TIMEOUT_MS - 1)).toHaveLength(1);
    expect(resync.holding(31, RESYNC_TIMEOUT_MS)).toEqual([]);
    expect(resync.wants('seat', 1)).toBe(false);
  });
});
