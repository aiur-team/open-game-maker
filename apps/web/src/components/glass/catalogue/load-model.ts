import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** The model files the stage can show. Many packs hold only FBX or OBJ. */
const shown = new Set(['glb', 'gltf', 'fbx', 'obj']);
export const showsFormat = (format: string | undefined) => format === undefined || shown.has(format);

const standIn = /(?:^|_)LOD[1-9]\d*(?:_|$)|^U(?:BX|CP|CX|SP)_|collision|ConvexHull/i;

/** Collision shells and lower-detail copies fill the same space as the model and cover it: show only the model. */
export function withoutStandIns(scene: THREE.Object3D): void {
  const meshes: THREE.Object3D[] = [];
  scene.traverse((object) => void (object instanceof THREE.Mesh && meshes.push(object)));
  // A mesh of several materials arrives as a group that carries its name.
  const extra = meshes.filter((mesh) => standIn.test(mesh.name) || standIn.test(mesh.parent?.name ?? ''));
  if (extra.length < meshes.length) for (const mesh of extra) mesh.removeFromParent();
}

/** Some exports let a whole material glow pure white, which hides its picture. */
export function withoutFalseGlow(scene: THREE.Object3D): void {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of [object.material].flat() as Partial<THREE.MeshStandardMaterial>[])
      if (material.emissive?.getHex() === 0xffffff && !material.emissiveMap) material.emissive.set(0);
  });
}

/** A picture that never came would paint its part black: leave it out and show the shape in a neutral finish. */
export function withoutMissingPictures(scene: THREE.Object3D): void {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    for (const material of [object.material].flat() as THREE.Material[]) {
      const slots = material as unknown as Record<string, unknown>;
      for (const [slot, value] of Object.entries(slots)) {
        if (!(value instanceof THREE.Texture) || value.image) continue;
        slots[slot] = null;
        if (slot === 'map' && slots.color instanceof THREE.Color) slots.color.set(0xcfc8bb);
        material.needsUpdate = true;
      }
    }
  });
}

/** Read a model with the loader of its format; the two rare ones load only when such a model is opened. */
export async function loadModel(
  gltf: GLTFLoader,
  url: string,
  format?: string,
): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  if (format !== 'fbx' && format !== 'obj') {
    const model = await gltf.loadAsync(url);
    withoutStandIns(model.scene);
    withoutFalseGlow(model.scene);
    return model;
  }
  const loader =
    format === 'fbx'
      ? new (await import('three/examples/jsm/loaders/FBXLoader.js')).FBXLoader(gltf.manager)
      : new (await import('three/examples/jsm/loaders/OBJLoader.js')).OBJLoader(gltf.manager);
  loader.setWithCredentials(gltf.withCredentials).setCrossOrigin(gltf.crossOrigin);
  const settled = new Promise<void>((resolve) => (gltf.manager.onLoad = resolve));
  const scene = await loader.loadAsync(url);
  await settled;
  withoutStandIns(scene);
  withoutMissingPictures(scene);
  return { scene, animations: scene.animations };
}
