import * as THREE from 'three';
import { expect, it } from 'vitest';
import { withoutFalseGlow, withoutMissingPictures, withoutStandIns } from './load-model';

it('shows a part whose picture is missing in a neutral finish, and leaves the others alone', () => {
  const bare = new THREE.MeshPhongMaterial({ color: 0x000000, map: new THREE.Texture() });
  const picture = new THREE.Texture({ width: 1, height: 1 } as HTMLImageElement);
  const painted = new THREE.MeshPhongMaterial({ color: 0xff0000, map: picture });
  withoutMissingPictures(new THREE.Mesh(new THREE.BoxGeometry(), [bare, painted]));
  expect(bare.map).toBeNull();
  expect(bare.color.r).toBeGreaterThan(0.5);
  expect(painted.map).toBe(picture);
  expect(painted.color.getHex()).toBe(0xff0000);
});

const named = (name: string, ...parts: THREE.Object3D[]) => {
  const object = parts.length ? new THREE.Group().add(...parts) : new THREE.Mesh();
  object.name = name;
  return object;
};

it('shows a model without the collision shell and lower-detail copies that cover it', () => {
  const flower = named('Flower_LOD0');
  const scene = named('Scene', named('Flower_ConvexHulls'), flower, named('Flower_LOD1', named('Flower001_1')));
  withoutStandIns(scene);
  const left: THREE.Object3D[] = [];
  scene.traverse((object) => void (object instanceof THREE.Mesh && left.push(object)));
  expect(left).toEqual([flower]);
});

it('keeps a model that is nothing but a shell', () => {
  const shell = named('Wall_Collision');
  withoutStandIns(named('Scene', shell));
  expect(shell.parent).not.toBeNull();
});

it('switches off a pure white glow that hides the picture, and keeps a real one', () => {
  const washed = new THREE.MeshStandardMaterial({ emissive: 0xffffff });
  const lamp = new THREE.MeshStandardMaterial({ emissive: 0xffffff, emissiveMap: new THREE.Texture() });
  const ember = new THREE.MeshStandardMaterial({ emissive: 0xff4400 });
  withoutFalseGlow(new THREE.Mesh(new THREE.BoxGeometry(), [washed, lamp, ember]));
  expect([washed, lamp, ember].map(({ emissive }) => emissive.getHex())).toEqual([0, 0xffffff, 0xff4400]);
});
