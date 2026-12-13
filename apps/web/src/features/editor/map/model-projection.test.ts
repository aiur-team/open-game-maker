import { Box3, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { modelFrame } from './model-projection';

it('keeps model dimensions in a shared world scale and anchors the origin', () => {
  const small = modelFrame(new Box3(new Vector3(-0.25, 0, -0.25), new Vector3(0.25, 0.5, 0.25)));
  const large = modelFrame(new Box3(new Vector3(-2, 0, -2), new Vector3(2, 4, 2)));
  expect(large.width * large.scale).toBeGreaterThan(small.width * small.scale * 5);
  expect(large.height * large.scale).toBeGreaterThan(small.height * small.scale * 5);
  expect(small.anchorX).toBeGreaterThan(0);
  expect(small.anchorY).toBeGreaterThan(0);
});
