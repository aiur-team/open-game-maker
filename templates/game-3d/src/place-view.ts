import type { Box } from '@gm/sdk/motion';
import type { Cell } from '@gm/sdk/nav';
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

export const WALL_HEIGHT = 2;
/** The pieces of a drawing that a player never sees. */
const MARKS = ['opening', 'start'];
const blocks = new Map(
  editorItems(manifest.editorCategories!.find(({ id }) => id === 'map')!).map(({ id, block }) => [id, block]),
);

/** Cells joined into as few boxes as they lie in: every edge between two boxes costs a slow device time to draw. */
export function joined(cells: readonly Cell[]): Box[] {
  const rows = new Map<number, number[]>();
  for (const { x, y } of cells) rows.set(y, [...(rows.get(y) ?? []), x]);
  const boxes: Box[] = [];
  let above = new Map<string, Box>();
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const xs = rows.get(y)!.sort((a, b) => a - b);
    const row = new Map<string, Box>();
    for (let first = 0, last = 0; first < xs.length; first = last) {
      while (last < xs.length && xs[last] === xs[first]! + last - first) last += 1;
      const run = `${xs[first]},${last - first}`;
      const box = above.get(run);
      if (box && box.y + box.height / 2 === y - 0.5) {
        box.y += 0.5;
        box.height += 1;
        row.set(run, box);
        continue;
      }
      const made = { x: (xs[first]! + xs[last - 1]!) / 2, y, width: last - first, height: 1 };
      boxes.push(made);
      row.set(run, made);
    }
    above = row;
  }
  return boxes;
}

/**
 * The floor and walls of a place as grey boxes. The ground round it is the background colour of the scene: the camera
 * looks down, so nothing but ground is ever behind a place, and a lit ground over the whole screen made a frame take
 * four times as long without a graphics card.
 */
export function drawPlace(scene: Scene, plan: Plan) {
  const floorMaterial = new MeshStandardMaterial({ color: 0x717b74, roughness: 0.9 });
  const wallMaterial = new MeshStandardMaterial({ color: 0x89929a, roughness: 0.85 });
  const box = new BoxGeometry(1, 1, 1);
  const place = new Group();
  const pieces = new Group();
  scene.add(place, pieces);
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
    const floors = joined(next.cells);
    const floor = new InstancedMesh(box, floorMaterial, floors.length);
    const at = new Matrix4();
    floors.forEach(({ x, y: z, width, height: depth }, index) =>
      floor.setMatrixAt(index, at.makeScale(width, 0.2, depth).setPosition(x, -0.1, z)),
    );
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
      for (const made of [box, floorMaterial, wallMaterial, unseen, ...marks.values()]) made.dispose();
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
