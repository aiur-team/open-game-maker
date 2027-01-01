import { editorProjection } from '@gm/sdk/three';
import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  type Camera,
  type Object3D,
} from 'three';

import type { GameSave, SceneAdapter } from './game.js';
import { reach, solidBoxes, type Plan } from './plan.js';

export interface SceneHandle extends SceneAdapter {
  scene: Scene;
  camera: Camera;
  setCamera(camera: Camera): void;
  /** Draws another place. */
  setPlan(plan: Plan): void;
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

  const floorMaterial = new MeshStandardMaterial({ color: 0x717b74, roughness: 0.9 });
  const wallMaterial = new MeshStandardMaterial({ color: 0x89929a, roughness: 0.85 });
  const playerMaterial = new MeshStandardMaterial({ color: 0xe5a34d, roughness: 0.65 });
  const groundMaterial = new MeshStandardMaterial({ color: 0x9aa49d, roughness: 1 });
  const box = new BoxGeometry(1, 1, 1);
  /* What a player who goes out through an opening stands on. */
  const ground = new Mesh(box, groundMaterial);
  ground.scale.set(200, 0.2, 200);
  ground.position.y = -0.15;
  scene.add(ground);

  const wallHeight = 2;
  const place = new Group();
  scene.add(place);
  const setPlan = (next: Plan) => {
    for (const child of place.children) if (child instanceof InstancedMesh) child.dispose();
    place.clear();
    const floor = new InstancedMesh(box, floorMaterial, next.cells.length);
    const at = new Matrix4().makeScale(1, 0.2, 1);
    next.cells.forEach(({ x, y: z }, index) => floor.setMatrixAt(index, at.setPosition(x, -0.1, z)));
    place.add(floor);
    for (const { x, y: z, width, height: depth } of solidBoxes(next)) {
      const wall = new Mesh(box, wallMaterial);
      wall.scale.set(width, wallHeight, depth);
      wall.position.set(x, wallHeight / 2, z);
      wall.userData.occluder = true;
      place.add(wall);
    }
  };
  setPlan(plan);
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

  const adapter: SceneHandle = {
    ...editorProjection({ camera: () => adapter.camera, things: entities }),
    scene,
    camera,
    setPlan,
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
      for (const child of place.children) if (child instanceof InstancedMesh) child.dispose();
      box.dispose();
      groundMaterial.dispose();
      for (const mesh of players.values()) mesh.geometry.dispose();
      floorMaterial.dispose();
      wallMaterial.dispose();
      playerMaterial.dispose();
      players.clear();
    },
  };
  return adapter;
}
