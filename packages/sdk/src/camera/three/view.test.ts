import type { EditorView } from '@ogm/contracts/game';
import { OrthographicCamera, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { viewThree } from './view.js';

const point = new Vector3(3, 0, -2);
const view: EditorView = { pan: [0.4, -0.7], zoom: 2.5 };

function placed<T extends OrthographicCamera | PerspectiveCamera>(camera: T): T {
  camera.position.set(1, 1.25, 1.05).normalize().multiplyScalar(30);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}
function onScreen(camera: OrthographicCamera | PerspectiveCamera): [number, number] {
  const { x, y } = point.clone().project(camera);
  return [(x + 1) / 2, (1 - y) / 2];
}

it.each([
  ['orthographic', () => new OrthographicCamera(-8, 8, 5, -5, 0.1, 200), [1.455, -0.0987]],
  ['perspective', () => new PerspectiveCamera(50, 1.6, 0.1, 200), [1.1015, -0.1632]],
] as const)('moves and zooms the picture of an %s camera, and picks what it shows', (_, create, expected) => {
  const camera = placed(create());
  const before = onScreen(camera);
  const projection = camera.projectionMatrix.clone();
  viewThree(camera, { pan: [0.1, 0.2], zoom: 0.25 });
  viewThree(camera, view);

  const [x, y] = onScreen(camera);
  expect(x).toBeCloseTo(expected[0], 4);
  expect(y).toBeCloseTo(expected[1], 4);
  expect(x).toBeCloseTo(0.5 + (before[0] - 0.5) * view.zoom + view.pan[0], 10);
  expect(y).toBeCloseTo(0.5 + (before[1] - 0.5) * view.zoom + view.pan[1], 10);

  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera);
  const hit = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0)), new Vector3())!;
  expect(hit.distanceTo(point)).toBeLessThan(1e-9);
  if (camera instanceof PerspectiveCamera) expect(camera.aspect).toBe(1.6);

  viewThree(camera, { pan: [0, 0], zoom: 1 });
  expect(camera.projectionMatrix.equals(projection)).toBe(true);
});

it('keeps the view when the frame changes its shape', () => {
  const camera = placed(new PerspectiveCamera(50, 1.6, 0.1, 200));
  viewThree(camera, view);
  camera.aspect = 0.5;
  camera.updateProjectionMatrix();
  const resized = onScreen(camera);
  viewThree(camera, view);
  expect(camera.aspect).toBe(0.5);
  expect(onScreen(camera)[0]).toBeCloseTo(resized[0], 10);
  expect(onScreen(camera)[1]).toBeCloseTo(resized[1], 10);
});
