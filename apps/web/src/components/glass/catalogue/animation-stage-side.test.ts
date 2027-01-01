import * as THREE from 'three';
import { expect, it, vi } from 'vitest';

const model = vi.hoisted(() => ({ size: [1, 1, 1] as [number, number, number], beside: 0 }));
const render = vi.hoisted(() => vi.fn<(scene: unknown, camera: THREE.PerspectiveCamera) => void>());
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    render = render;
  },
}));
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    loadAsync = async () => ({
      scene: new THREE.Mesh(new THREE.BoxGeometry(...model.size).translate(model.beside, 0, 0)),
      animations: [],
    });
  },
}));

import { AnimationStage } from './animation-stage';

it.each([
  ['a cube', [1, 1, 1]],
  ['a tile', [3, 0.1, 3]],
  ['a pole', [0.2, 4, 0.2]],
  ['a fence', [0.1, 1, 5]],
] as const)('shows all of %s from the side it is asked for', async (_name, [x, y, z]) => {
  model.size = [x, y, z];
  const stage = new AnimationStage(document.createElement('canvas'));
  stage.lookFrom(1, 0.8, 1);
  await stage.load('/model.glb');
  stage.render(0, true);
  const camera = render.mock.lastCall![1];
  expect(
    camera.position
      .clone()
      .normalize()
      .distanceTo(new THREE.Vector3(1, 0.8, 1).normalize()),
  ).toBeCloseTo(0);
  camera.updateMatrixWorld();
  const corners = [-0.5, 0.5].flatMap((a) =>
    [-0.5, 0.5].flatMap((b) => [-0.5, 0.5].map((c) => new THREE.Vector3(a * x, b * y, c * z).project(camera))),
  );
  for (const corner of corners) expect(Math.max(Math.abs(corner.x), Math.abs(corner.y))).toBeLessThanOrEqual(1);
});

it('turns a model around its own middle when its origin lies beside it', async () => {
  model.size = [1, 1, 1];
  model.beside = 20;
  const stage = new AnimationStage(document.createElement('canvas'));
  await stage.load('/model.glb');
  stage.setRotation(Math.PI / 2);
  stage.render(0, true);
  const scene = render.mock.lastCall![0] as THREE.Scene;
  const box = new THREE.Box3().setFromObject(scene.getObjectByProperty('isMesh', true)!, true);
  expect(box.getCenter(new THREE.Vector3()).distanceTo(new THREE.Vector3(20, 0, 0))).toBeCloseTo(0);
});
