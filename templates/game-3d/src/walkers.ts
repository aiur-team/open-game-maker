import { BoxGeometry, Mesh, MeshStandardMaterial, type Scene } from 'three';

import { WALKER_SIZE, type Walker } from './arena.js';

/** Draws the walkers of the test arena: call what this returns with those there are, each frame. */
export function drawWalkers(scene: Scene): (walkers: readonly Walker[]) => void {
  const material = new MeshStandardMaterial({ color: 0xe0675a, roughness: 0.65 });
  const geometry = new BoxGeometry(WALKER_SIZE, WALKER_SIZE, WALKER_SIZE);
  const meshes = new Map<string, Mesh>();
  return (walkers) => {
    for (const [id, mesh] of meshes) {
      if (walkers.some((walker) => walker.id === id)) continue;
      scene.remove(mesh);
      meshes.delete(id);
    }
    for (const { id, position } of walkers) {
      let mesh = meshes.get(id);
      if (!mesh) {
        mesh = new Mesh(geometry, material);
        /* The scene's `pick` and `worldToScreen` find it by this. */
        mesh.userData.entityId = id;
        meshes.set(id, mesh);
        scene.add(mesh);
      }
      mesh.position.set(position[0], WALKER_SIZE / 2, position[2]);
    }
  };
}
