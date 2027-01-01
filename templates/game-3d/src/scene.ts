import { editorProjection } from '@gm/sdk/three';
import {
  CapsuleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  type Camera,
  type Object3D,
} from 'three';

import type { SceneDoc } from '@ogm/contracts';

import type { GameSave, SceneAdapter } from './game.js';
import { drawPlace } from './place-view.js';
import { reach, type Plan } from './plan.js';

export interface SceneHandle extends SceneAdapter {
  scene: Scene;
  camera: Camera;
  setCamera(camera: Camera): void;
  /** Draws another place. The pieces of `drawing` can be pointed at, and nothing else. */
  setPlan(plan: Plan, drawing?: SceneDoc): void;
  sync(state: GameSave): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createScene(plan: Plan): SceneHandle {
  const scene = new Scene();
  scene.background = new Color(0xb8c0c8);
  const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 200);
  const size = 2 * reach(plan);
  camera.position.set(size * 0.75, size * 0.7, size * 0.75);
  camera.lookAt(0, 0, 0);

  const playerMaterial = new MeshStandardMaterial({ color: 0xe5a34d, roughness: 0.65 });
  const place = drawPlace(scene, plan);
  scene.add(new HemisphereLight(0xffffff, 0x4d5560, 2.2));
  const sun = new DirectionalLight(0xffffff, 2.5);
  sun.position.set(6, 10, 4);
  scene.add(sun);

  const players = new Map<string, Mesh>();
  /* What the editor can select: everything in the scene that carries the id of an entity. */
  const entities = () => {
    const found = new Map<string, Object3D>();
    scene.traverse((object) => {
      if (typeof object.userData.entityId === 'string') found.set(object.userData.entityId, object);
    });
    return found;
  };

  const projection = editorProjection({ camera: () => adapter.camera, things: entities });

  const adapter: SceneHandle = {
    ...projection,
    pick: (x, y) => projection.pick(x, y, place.isOpen() ? (id) => id.startsWith('object:') : undefined),
    scene,
    camera,
    setPlan: place.setPlan,
    setCamera(nextCamera) {
      adapter.camera = nextCamera;
    },
    sync(state) {
      for (const [id, mesh] of players) {
        if (state.players[id]) continue;
        scene.remove(mesh);
        mesh.geometry.dispose();
        players.delete(id);
      }
      for (const player of Object.values(state.players)) {
        let mesh = players.get(player.id);
        if (!mesh) {
          mesh = new Mesh(new CapsuleGeometry(0.4, 1, 4, 8), playerMaterial);
          mesh.userData.entityId = player.id;
          players.set(player.id, mesh);
          scene.add(mesh);
        }
        mesh.position.fromArray(player.position);
      }
    },
    resize(width, height) {
      if (width <= 0 || height <= 0) return;
      if (adapter.camera instanceof PerspectiveCamera) {
        adapter.camera.aspect = width / height;
        adapter.camera.updateProjectionMatrix();
      }
    },
    dispose() {
      place.dispose();
      for (const mesh of players.values()) mesh.geometry.dispose();
      playerMaterial.dispose();
      players.clear();
    },
  };
  return adapter;
}
