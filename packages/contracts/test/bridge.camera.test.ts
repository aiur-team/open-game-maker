import { expect, it } from 'vitest';

import { hostToGameSchema } from '../src/bridge.js';
import { emittedValidator } from './json-schema.js';

const camera = (payload: object) => ({ v: 1, id: 'c1', t: 'editor.camera', payload });

it.each([
  { pan: [0.4, -0.7], zoom: 2.5 },
  { pan: [-10_000, 10_000], zoom: 0.25 },
  { mode: 'follow', pan: [0, 0], zoom: 4 },
])('takes a whole view in editor.camera, with or without a mode: %j', (payload) => {
  expect(hostToGameSchema.parse(camera(payload))).toEqual(camera(payload));
  expect(emittedValidator('bridge.v1')(camera(payload))).toBe(true);
});

// Half a view, or one that is not a number, would leave a game on a picture the creator can't find back from.
it('refuses half a view, one past the limits and one that is not finite', () => {
  const refused = [
    {},
    { pan: [0, 0] },
    { zoom: 2 },
    { mode: 'free', zoom: 2 },
    { pan: [0], zoom: 1 },
    { pan: [0, 0, 0], zoom: 1 },
    { pan: [0, '0'], zoom: 1 },
    ...[0, -1, 0.24, 4.01, Number.NaN, Number.POSITIVE_INFINITY].map((zoom) => ({ pan: [0, 0], zoom })),
    ...[Number.NaN, Number.POSITIVE_INFINITY, 10_001].map((x) => ({ pan: [x, 0], zoom: 1 })),
  ];
  for (const payload of refused) expect(hostToGameSchema.safeParse(camera(payload)).success).toBe(false);
});
