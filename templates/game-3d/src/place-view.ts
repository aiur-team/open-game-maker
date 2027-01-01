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

import type { SceneDoc } from '@ogm/contracts';
import { editorItems } from '@ogm/contracts/browser';

import { manifest } from './manifest.js';
import { reach, solidBoxes, type Plan } from './plan.js';

const WALL_HEIGHT = 2;
/** The pieces of a drawing that a player never sees. */
const MARKS = ['opening', 'start'];
const blocks = new Map(
  editorItems(manifest.editorCategories!.find(({ id }) => id === 'map')!).map(({ id, block }) => [id, block]),
);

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
  const pieces = new Group();
  scene.add(ground, place, pieces);
  const unseen = new MeshStandardMaterial({ visible: false });
  const marks = new Map(MARKS.map((id) => [id, new MeshStandardMaterial({ color: blocks.get(id)?.color })]));

  /** Each piece of the drawing by itself, for the editor to find: walls in one line are one box to look at. */
  const setDrawing = (drawing: SceneDoc | undefined, { middle }: Plan) => {
    pieces.clear();
    for (const [id, { pose, props }] of Object.entries(drawing?.objects ?? {})) {
      const item = String(props?.item);
      const height = item === 'wall' ? WALL_HEIGHT : (blocks.get(item)?.height ?? 0) + 0.02;
      const block = new Mesh(box, marks.get(item) ?? unseen);
      block.scale.set(1, height, 1);
      block.position.y = height / 2;
      const piece = new Group();
      piece.userData.entityId = `object:${id}`;
      piece.position.set(Math.round(pose.x) - middle.x, 0, Math.round(pose.y) - middle.y);
      pieces.add(piece.add(block));
    }
  };

  const clear = () => {
    for (const child of place.children) if (child instanceof InstancedMesh) child.dispose();
    place.clear();
  };
  const setPlan = (next: Plan, drawing?: SceneDoc) => {
    clear();
    setDrawing(drawing, next);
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
    /** The pieces of the drawing that is being changed. */
    pieces: () => (pieces.children.length ? pieces : undefined),
    dispose() {
      clear();
      for (const made of [box, floorMaterial, wallMaterial, groundMaterial, unseen, ...marks.values()]) made.dispose();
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
