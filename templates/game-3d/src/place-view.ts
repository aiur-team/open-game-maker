import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type OrthographicCamera,
  type Scene,
} from 'three';

import { reach, solidBoxes, type Plan } from './plan.js';

const WALL_HEIGHT = 2;

/** The floor and walls of a place as grey boxes, and the ground that a player who goes out stands on. */
export function drawPlace(scene: Scene, plan: Plan) {
  const floorMaterial = new MeshStandardMaterial({ color: 0x717b74, roughness: 0.9 });
  const wallMaterial = new MeshStandardMaterial({ color: 0x89929a, roughness: 0.85 });
  const groundMaterial = new MeshStandardMaterial({ color: 0x9aa49d, roughness: 1 });
  const box = new BoxGeometry(1, 1, 1);
  const ground = new Mesh(box, groundMaterial);
  ground.scale.set(200, 0.2, 200);
  ground.position.y = -0.15;
  const place = new Group();
  scene.add(ground, place);

  const clear = () => {
    for (const child of place.children) if (child instanceof InstancedMesh) child.dispose();
    place.clear();
  };
  const setPlan = (next: Plan) => {
    clear();
    const floor = new InstancedMesh(box, floorMaterial, next.cells.length);
    const at = new Matrix4().makeScale(1, 0.2, 1);
    next.cells.forEach(({ x, y: z }, index) => floor.setMatrixAt(index, at.setPosition(x, -0.1, z)));
    place.add(floor);
    for (const { x, y: z, width, height: depth } of solidBoxes(next)) {
      const wall = new Mesh(box, wallMaterial);
      wall.scale.set(width, WALL_HEIGHT, depth);
      wall.position.set(x, WALL_HEIGHT / 2, z);
      wall.userData.occluder = true;
      place.add(wall);
    }
  };
  setPlan(plan);
  return {
    setPlan,
    dispose() {
      clear();
      for (const made of [box, floorMaterial, wallMaterial, groundMaterial]) made.dispose();
    },
  };
}

/** Shows the whole place in the editor, whatever the shape of the screen. */
export function frameAll(camera: OrthographicCamera, { width, height }: HTMLCanvasElement, plan: Plan) {
  const aspect = height > 0 ? width / height : 1;
  const half = 1.7 * reach(plan);
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.top = half;
  camera.bottom = -half;
  camera.updateProjectionMatrix();
  return camera;
}
