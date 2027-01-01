import type { TargetRef, Vec3 } from '@ogm/contracts';
import { Plane, Raycaster, Vector2, Vector3, type Camera, type Object3D } from 'three';

export interface EditorProjectionOptions {
  /** The camera of the picture now. Asked each time, so a game may change it. */
  camera: () => Camera;
  /** What can be selected, by the id the editor knows it by. Asked each time. */
  things: () => ReadonlyMap<string, Object3D>;
  /** Height of the flat ground. Default 0. */
  ground?: number;
}

export interface EditorProjection {
  /** The nearest visible thing at a point of the picture (0..1). `editable` lets it look past the others. */
  pick(x: number, y: number, editable?: (id: string) => boolean): TargetRef[];
  /** The ground under a point of the picture, or null where there is none. */
  screenToWorld(x: number, y: number): Vec3 | null;
  /** Where a thing is in the picture, or null when it is hidden, gone or out of view. */
  worldToScreen(id: string): { x: number; y: number } | null;
}

/** Answers for a three.js game what the editor asks: `GameInstance.pick`, `screenToWorld` and `worldToScreen`. */
export function editorProjection({ camera, things, ground = 0 }: EditorProjectionOptions): EditorProjection {
  const ray = new Raycaster();
  const ndc = new Vector2();
  const point = new Vector3();
  const floor = new Plane(new Vector3(0, 1, 0), -ground);

  const current = () => {
    const now = camera();
    now.updateWorldMatrix(true, false);
    return now;
  };
  const aim = (x: number, y: number) => ray.setFromCamera(ndc.set(x * 2 - 1, 1 - y * 2), current());

  return {
    pick(x, y, editable = () => true) {
      aim(x, y);
      const candidates = new Map<Object3D, string>();
      for (const [id, root] of things()) {
        if (!editable(id) || !isShown(root)) continue;
        root.updateWorldMatrix(true, true);
        candidates.set(root, id);
      }
      for (const hit of ray.intersectObjects([...candidates.keys()], true)) {
        for (let node: Object3D | null = hit.object; node?.visible; node = node.parent) {
          const id = candidates.get(node);
          if (id !== undefined) return [{ kind: 'entity', id }];
        }
      }
      return [];
    },
    screenToWorld(x, y) {
      aim(x, y);
      return ray.ray.intersectPlane(floor, point)?.toArray() ?? null;
    },
    worldToScreen(id) {
      const root = things().get(id);
      if (!root || !isShown(root)) return null;
      root.getWorldPosition(point).project(current());
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) return null;
      return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
    },
  };
}

function isShown(thing: Object3D): boolean {
  for (let node: Object3D | null = thing; node; node = node.parent) if (!node.visible) return false;
  return true;
}
