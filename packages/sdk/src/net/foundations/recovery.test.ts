import { describe, expect, it } from 'vitest';

import { RECOVERY_PER_SEC, RecoveryBook, REPEAT_MS } from './recovery.js';

describe('recovery bookkeeping', () => {
  it('coalesces per scope and frees the slot when a response arrives', () => {
    const book = new RecoveryBook();
    expect(book.request('shared', 300, 1_000)).toEqual({ scope: 'shared', tick: 300 });
    expect(book.request('shared', 330, 1_100)).toBeUndefined();
    expect(book.request('seat', 330, 1_100, 1)).toEqual({ scope: 'seat', tick: 330, seat: 1 });
    book.settle('shared');
    expect(book.request('shared', 360, 1_200)).toEqual({ scope: 'shared', tick: 360 });
    expect(book.recoveries).toBe(3);
  });

  it('caps requests at four per second', () => {
    const book = new RecoveryBook();
    for (let index = 0; index < RECOVERY_PER_SEC; index += 1) {
      expect(book.request('shared', index, 1_000)).toBeDefined();
      book.settle('shared');
    }
    expect(book.request('shared', 99, 1_500)).toBeUndefined();
    expect(book.request('shared', 99, 2_001)).toBeDefined();
  });

  it('asks again when nobody answered in time', () => {
    const book = new RecoveryBook();
    expect(book.request('seat', 10, 1_000, 1)).toBeDefined();
    expect(book.request('seat', 10, 1_999, 1)).toBeUndefined();
    expect(book.request('seat', 10, 2_000, 1)).toBeDefined();
  });

  it('hears requests that a stall held back as one, and a later one as new, because its answer may be lost', () => {
    const book = new RecoveryBook();
    const ask = { scope: 'seat', tick: 10, seat: 1 } as const;
    expect(book.repeats(ask, 0, 9_000)).toBe(false);
    expect(book.repeats(ask, 0, 9_001)).toBe(true);
    expect(book.repeats(ask, 2, 9_001)).toBe(false);
    expect(book.repeats({ ...ask, tick: 11 }, 0, 9_002)).toBe(false);
    expect(book.repeats({ ...ask, tick: 11 }, 0, 9_002 + REPEAT_MS)).toBe(false);
  });

  it('trips the breaker on the fourth hard resync inside sixty seconds', () => {
    const book = new RecoveryBook();
    book.recordResync(1_000);
    book.recordResync(2_000);
    book.recordResync(3_000);
    expect(book.desynced).toBe(false);
    book.recordResync(4_000);
    expect(book.desynced).toBe(true);
    expect(book.hardResyncs).toBe(4);
    expect(book.request('shared', 1, 5_000)).toBeUndefined();
    // Missing input can still be asked for: nothing steps without it.
    expect(book.request('seat', 1, 5_000, 1)).toBeDefined();
    // It closes again once the window has room: a seat left wrong for the whole match decides its own winner.
    expect(book.request('shared', 1, 61_001)).toBeDefined();
  });

  it('forgets resyncs older than the window and resets per epoch', () => {
    const book = new RecoveryBook();
    for (let index = 0; index < 3; index += 1) book.recordResync(index * 1_000);
    book.recordResync(70_000);
    expect(book.desynced).toBe(false);
    book.reset();
    expect(book.hardResyncs).toBe(0);
    expect(book.desynced).toBe(false);
    expect(book.pending).toEqual([]);
  });
});
