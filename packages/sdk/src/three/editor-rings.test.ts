import { BoxGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, RingGeometry, Scene } from 'three';
import { expect, it } from 'vitest';

import { editorRings } from './editor-rings.js';

/* Straight down on a 10 by 10 ground, drawn 400 pixels wide: one world unit is 40 pixels. */
function world() {
  const scene = new Scene();
  const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.set(0, 20, 0);
  camera.lookAt(0, 0, 0);
  const brute = new Mesh(new BoxGeometry(1, 2, 1), new MeshBasicMaterial());
  brute.position.set(2, 1, -1);
  scene.add(brute);
  /* Found as the 3D template marks what can be selected. */
  brute.userData.entityId = 'brute';
  const rings = editorRings({
    scene,
    camera: () => camera,
    size: () => ({ width: 400, height: 400 }),
  });
  const drawn = () =>
    scene.children.filter(
      (child): child is Mesh<RingGeometry> => child instanceof Mesh && child.geometry instanceof RingGeometry,
    );
  return { brute, rings, drawn };
}

const ring = { id: 'brute', state: 'selected', width: 80, height: 30, line: 3, color: '#74c8ed' } as const;

it('lays a ring flat on the ground under the thing, as wide as the editor says, and takes it away again', () => {
  const { rings, drawn } = world();
  expect(rings.drawRings([ring])).toBe(true);
  const [mesh] = drawn();
  expect(mesh!.position.toArray().map((n) => +n.toFixed(3))).toEqual([2, 0.01, -1]);
  expect(mesh!.rotation.x).toBeCloseTo(-Math.PI / 2);
  /* 80 pixels across is 2 units: a radius of 1, with a line of 3 of its 40 pixels. */
  expect(mesh!.geometry.parameters.outerRadius).toBeCloseTo(1);
  expect(mesh!.geometry.parameters.innerRadius).toBeCloseTo(1 - 3 / 40);
  expect(rings.drawRings([ring])).toBe(true);
  expect(drawn()).toHaveLength(1);
  expect(rings.drawRings([])).toBe(true);
  expect(drawn()).toHaveLength(0);
});

it('follows its thing, for the editor does not ask again when Undo puts that somewhere else', () => {
  const { brute, rings, drawn } = world();
  rings.drawRings([ring]);
  const [mesh] = drawn();
  brute.position.set(-3, 1, 2);
  (mesh!.onBeforeRender as () => void)();
  expect(mesh!.position.toArray()).toEqual([-3, 0.01, 2]);
});

it('says no for a thing it does not know, so the editor draws its own', () => {
  const { rings, drawn } = world();
  expect(rings.drawRings([{ ...ring, id: 'gone' }])).toBe(false);
  expect(drawn()).toHaveLength(0);
});

it('puts a ring in the hand where the editor says, not at the thing', () => {
  const { rings, drawn } = world();
  expect(rings.drawRings([{ ...ring, at: { x: 0.5, y: 0.5 } }])).toBe(true);
  expect(drawn()[0]!.position.x).toBeCloseTo(0);
  expect(drawn()[0]!.position.z).toBeCloseTo(0);
});
