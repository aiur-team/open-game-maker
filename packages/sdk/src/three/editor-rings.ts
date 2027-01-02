import type { EditorRing } from '@ogm/contracts/game';
import {
  Color,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  RingGeometry,
  Vector2,
  Vector3,
  type Camera,
  type Object3D,
  type Scene,
} from 'three';

export interface EditorRingsOptions {
  scene: Scene;
  /** The camera of the picture now. Asked each time, so a game may change it. */
  camera: () => Camera;
  /** What can be selected, by the id the editor knows it by. Asked each time. Default: each object in the scene with a
   * string `userData.entityId`, as the 3D template marks them. */
  things?: () => ReadonlyMap<string, Object3D>;
  /** The picture's size in CSS pixels, as the editor measures its rings. Default: the game's whole page. */
  size?: () => { width: number; height: number };
  /** Height of the flat ground. Default 0. */
  ground?: number;
}

export interface EditorRings {
  /** `GameInstance.drawRings`: these rings and no others, and whether all of them were drawn. */
  drawRings(rings: readonly EditorRing[]): boolean;
  dispose(): void;
}

/** Just above the ground, so the floor does not flicker through the ring. */
const LIFT = 0.01;

/**
 * Lays the editor's rings flat on the ground under the selected things of a three.js game. What stands on a ring hides
 * its back half and its front stays in sight, as the boards draw it (Kevin, 2027-01-01, #5174). Each ring is as wide in
 * the picture as the editor's own would be.
 */
export function editorRings({
  scene,
  camera,
  things = () => marked(scene),
  size = () => ({ width: innerWidth, height: innerHeight }),
  ground = 0,
}: EditorRingsOptions): EditorRings {
  const drawn = new Map<string, Mesh<RingGeometry, MeshBasicMaterial>>();
  const floor = new Plane(new Vector3(0, 1, 0), -ground);
  const ray = new Raycaster();
  const ndc = new Vector2();
  const middle = new Vector3();
  const edge = new Vector3();

  const onGround = (view: Camera, x: number, y: number, out: Vector3) => {
    ray.setFromCamera(ndc.set(x * 2 - 1, 1 - y * 2), view);
    return ray.ray.intersectPlane(floor, out);
  };
  const remove = (id: string) => {
    const mesh = drawn.get(id);
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    drawn.delete(id);
  };
  const draw = (view: Camera, ring: EditorRing, width: number): boolean => {
    if (ring.at) {
      if (!onGround(view, ring.at.x, ring.at.y, middle)) return false;
    } else {
      const root = things().get(ring.id);
      if (!root) return false;
      root.updateWorldMatrix(true, false);
      root.getWorldPosition(middle).setY(ground);
    }
    /* The ground point half the ring's width to the side, in the picture, gives its radius on the ground. */
    const seen = middle.clone().project(view);
    const x = (seen.x + 1) / 2 + ring.width / 2 / width;
    if (!onGround(view, x, (1 - seen.y) / 2, edge)) return false;
    const radius = middle.distanceTo(edge);
    if (!(radius > 0)) return false;
    const line = Math.min(radius, (radius * ring.line) / (ring.width / 2));
    remove(ring.id);
    const mesh = new Mesh(
      new RingGeometry(radius - line, radius, 64),
      new MeshBasicMaterial({ color: new Color(ring.color), transparent: true, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(middle.x, ground + LIFT, middle.z);
    if (!ring.at) {
      /* A ring follows its thing: after Undo the same thing is selected in another place, and the editor asks no more. */
      mesh.frustumCulled = false;
      mesh.onBeforeRender = () => {
        const { x, z } = things().get(ring.id)?.getWorldPosition(middle) ?? mesh.position;
        mesh.position.set(x, ground + LIFT, z);
        mesh.updateMatrixWorld();
      };
    }
    drawn.set(ring.id, mesh);
    scene.add(mesh);
    return true;
  };

  return {
    drawRings(rings) {
      const view = camera();
      view.updateWorldMatrix(true, false);
      const { width } = size();
      const wanted = new Set(rings.map(({ id }) => id));
      for (const id of [...drawn.keys()]) if (!wanted.has(id)) remove(id);
      if (!rings.length) return true;
      if (!(width > 0)) return false;
      return rings.every((ring) => draw(view, ring, width));
    },
    dispose() {
      for (const id of [...drawn.keys()]) remove(id);
    },
  };
}

function marked(scene: Scene): Map<string, Object3D> {
  const found = new Map<string, Object3D>();
  scene.traverse((object) => {
    if (typeof object.userData.entityId === 'string') found.set(object.userData.entityId, object);
  });
  return found;
}
