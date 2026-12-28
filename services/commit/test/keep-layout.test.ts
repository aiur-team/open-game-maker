import { expect, it } from 'vitest';

import { keepLayout } from '../src/ops/keep-layout.js';

const pretty = `{
  "schemaVersion": 1,
  "globals": {
    "hero.hearts": 3,
    "map": ["##.#", "#..#"],
    "torch": { "x": 1, "z": [1, 2] }
  },
  "entities": {}
}
`;
const values = () => JSON.parse(pretty) as { globals: Record<string, unknown>; entities: Record<string, unknown> };

// One saved setting changed over 600 lines of a game's design file (#4520).
it('changes only the value that was saved', () => {
  const next = values();
  next.globals['hero.hearts'] = 5;
  (next.globals.torch as { z: number[] }).z[1] = 7;
  expect(keepLayout(pretty, next)).toBe(pretty.replace('3,', '5,').replace('[1, 2]', '[1, 7]'));
  const compact = JSON.stringify(values());
  expect(keepLayout(compact, next)).toBe(JSON.stringify(next));
});

it('adds and removes a setting in the layout of its neighbours', () => {
  const next = values();
  delete next.globals['hero.hearts'];
  next.globals['bat.count'] = 2;
  expect(keepLayout(pretty, next)).toBe(
    pretty.replace('    "hero.hearts": 3,\n', '').replace('"z": [1, 2] }\n', '"z": [1, 2] },\n    "bat.count": 2\n'),
  );
  delete next.globals.torch;
  expect(JSON.parse(keepLayout(pretty, next))).toEqual(next);
  next.globals = {};
  next.entities = { bat: { note: 'a "quoted", {odd} \\ text' } };
  expect(JSON.parse(keepLayout(pretty, next))).toEqual(next);
});

it('writes the right values whatever the file looks like', () => {
  const odd = `{ "a\\u0062" :1 , "long": "${'x, '.repeat(300)}", "list": [ ], "n": null }`;
  for (const next of [{ ab: 2, c: 1 }, { ab: 1, long: 'y', list: [{ d: 1 }], n: { e: [] } }, [], 7])
    expect(JSON.parse(keepLayout(odd, next))).toEqual(next);
});
