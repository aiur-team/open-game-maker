import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { canonicalize } from '../src/jcs.js';

it.each(['arrays', 'french', 'structures', 'unicode', 'values', 'weird'])(
  'matches the upstream %s vector byte for byte',
  (name) => {
    const input = readFileSync(new URL(`./jcs/input/${name}.txt`, import.meta.url), 'utf8');
    const expected = readFileSync(new URL(`./jcs/output/${name}.txt`, import.meta.url), 'utf8');
    expect(canonicalize(JSON.parse(input))).toBe(expected);
  },
);

it('serializes the RFC 8785 number and UTF-16 key order examples', () => {
  expect(canonicalize([333333333.33333329, 1e30, 4.5, 2e-3, 1e-27, -0])).toBe(
    '[333333333.3333333,1e+30,4.5,0.002,1e-27,0]',
  );
  expect(canonicalize({ '€': 1, '\r': 2, דּ: 3, '1': 4, '😀': 5, '\u0080': 6, ö: 7 })).toBe(
    '{"\\r":2,"1":4,"\u0080":6,"ö":7,"€":1,"😀":5,"דּ":3}',
  );
});

it('omits optional object fields and preserves nested JSON structure', () => {
  const shared = { b: { z: false, a: null }, a: ['x', 0], skip: undefined };
  expect(canonicalize([shared, shared])).toBe(
    '[{"a":["x",0],"b":{"a":null,"z":false}},{"a":["x",0],"b":{"a":null,"z":false}}]',
  );
});

it('refuses values that cannot be canonicalized as JSON', () => {
  const cycle: { self?: unknown } = {};
  cycle.self = cycle;
  for (const value of [NaN, Infinity, '\ud800', { '\udc00': true }, BigInt(1), [undefined], cycle, new Date(0)]) {
    expect(() => canonicalize(value)).toThrow(TypeError);
  }
});
