import { expect, it } from 'vitest';

import { cellOf, pointOf, sceneGroundSchema, type SceneGround } from '../src/browser.js';

/* A piece has to land where the finger is, in a room the game turned as well. */
it('finds the cell of a point again, also in a turned place', () => {
  const straight: SceneGround = { origin: [10, 1, -4], x: [2, 0, 0], y: [0, 0, 2] };
  const turned: SceneGround = { origin: [10, 1, -4], x: [0, 0, 2], y: [-2, 0, 0] };
  expect(pointOf(turned, { x: 3, y: 1 })).toEqual([8, 1, 2]);
  for (const ground of [straight, turned])
    for (const cell of [
      { x: 0, y: 0 },
      { x: 3, y: 1 },
      { x: -2, y: 5 },
    ]) {
      const [x, y, z] = pointOf(ground, cell);
      expect(cellOf(ground, [x + 0.7, y + 3, z - 0.7])).toEqual(cell);
    }
  expect(sceneGroundSchema.safeParse({ origin: [0, 0, 0], x: [1, 0, 0], y: [2, 0, 0] }).success).toBe(false);
});
