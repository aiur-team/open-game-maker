import { describe, expect, it } from 'vitest';

import { covers, Reconstructions } from './reconstructions.js';

describe('covers', () => {
  it('matches a published slice that only leaves out fields view redacted', () => {
    expect(covers({ seat: 1, p: 3, secret: 'x' }, { seat: 1, p: 3 })).toBe(true);
    expect(covers({ board: [[1, 2], [3]] }, { board: [[1, 2], [3]] })).toBe(true);
  });

  it('refuses a changed value, an extra key or a different array length', () => {
    expect(covers({ p: 3 }, { p: 4 })).toBe(false);
    expect(covers({ p: 3 }, { p: 3, score: 0 })).toBe(false);
    expect(covers({ board: [1, 2] }, { board: [1] })).toBe(false);
    expect(covers({ nested: { a: 1 } }, { nested: { a: 2 } })).toBe(false);
  });
});

describe('Reconstructions', () => {
  it('matches only a tick it recorded, and forgets after 120 ticks or an epoch reset', () => {
    let p = 0;
    const held = new Reconstructions(() => ({ p }));
    held.record(6, [{ seat: 1 }]);
    p = 9;
    held.record(200, [{ seat: 1 }]);

    expect(held.matches(1, 200, { p: 9 })).toBe(true);
    expect(held.matches(1, 6, { p: 0 })).toBe(false);
    expect(held.matches(1, 12, { p: 9 })).toBe(false);
    held.clear();
    expect(held.matches(1, 200, { p: 9 })).toBe(false);
  });

  it('skips a capture that cannot be serialized instead of throwing out of the step', () => {
    const held = new Reconstructions(() => ({ score: 1n }));
    expect(() => held.record(6, [{ seat: 1 }])).not.toThrow();
    expect(held.matches(1, 6, {})).toBe(false);
  });
});
