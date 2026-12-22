import {
  AmbientLight,
  Box3,
  DirectionalLight,
  LoadingManager,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { modelFrame } from './map/model-projection';
import { loadSceneModel } from './scene-media';
const cache = new Map<string, Promise<string>>();
const completed = new Set<string>();
const waitingViewers = new Map<string, Set<() => boolean>>();
let queue = Promise.resolve();
let sceneQueue = Promise.resolve();
let thumbnailRenderer: WebGLRenderer | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let nextLoad = 0;

/** Render actual locked models one at a time so a palette cannot exhaust WebGL contexts. */
export function renderSceneryThumbnail(
  url: string,
  rotation = 0,
  isVisible: () => boolean = () => true,
): Promise<string> {
  const key = `${url}#${rotation}`;
  const existing = cache.get(key);
  if (existing) {
    waitingViewers.get(key)?.add(isVisible);
    return existing;
  }
  const viewers = new Set([isVisible]);
  waitingViewers.set(key, viewers);
  const result = queue
    .then(() => {
      if (![...viewers].some((visible) => visible())) throw new Error('thumbnail not visible');
      return render(url, rotation, false);
    })
    .then((preview) => preview.image);
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  cache.set(key, result);
  void result.then(
    () => {
      if (waitingViewers.get(key) === viewers) waitingViewers.delete(key);
      if (cache.get(key) === result) {
        completed.add(key);
        if (completed.size > 200) {
          const oldest = completed.values().next().value!;
          completed.delete(oldest);
          cache.delete(oldest);
        }
      }
    },
    () => {
      if (waitingViewers.get(key) === viewers) waitingViewers.delete(key);
      if (cache.get(key) === result) cache.delete(key);
    },
  );
  return result;
}

export type SceneModelPreview = { image: string; anchorX: number; anchorY: number; scale: number };

/** Render with a shared world scale and preserve the model's origin for the map canvas. */
export function renderSceneModel(
  url: string,
  rotation: number,
  isActive: () => boolean,
  signal?: AbortSignal,
): Promise<SceneModelPreview> {
  const result = sceneQueue.then(() => {
    if (!isActive()) throw new Error('scene closed');
    return render(url, rotation, true, signal);
  });
  sceneQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function render(
  url: string,
  rotation: number,
  worldScale: boolean,
  signal?: AbortSignal,
): Promise<SceneModelPreview> {
  const manager = new LoadingManager();
  const loadId = ++nextLoad;
  // Three deduplicates FileLoader requests across managers by URL; isolate abortable renders without changing HTTP paths.
  manager.setURLModifier((resource) =>
    /^(?:blob|data):/i.test(resource)
      ? resource
      : `${resource}${resource.includes('#') ? '&' : '#'}ogm-preview-${loadId}`,
  );
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const loading = loadSceneModel(loader, url).then((gltf) => {
    if (expired) disposeModel(gltf.scene);
    return gltf;
  });
  let gltf: Awaited<typeof loading>;
  try {
    gltf = await Promise.race([
      loading,
      new Promise<never>((_, reject) => {
        abort = () => {
          expired = true;
          manager.abort();
          reject(new Error('scene closed'));
        };
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => {
          expired = true;
          manager.abort();
          reject(new Error('Model preview timed out'));
        }, 15_000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
  const model = gltf.scene;
  model.rotation.y = (rotation * Math.PI) / 180;
  let renderer: WebGLRenderer | undefined;
  try {
    const bounds = new Box3().setFromObject(model);
    if (bounds.isEmpty()) throw new Error('model has no visible bounds');
    const center = bounds.getCenter(new Vector3());
    const size = bounds.getSize(new Vector3());
    const radius = Math.max(size.x, size.y, size.z, 0.01);
    const scene = new Scene();
    scene.add(model, new AmbientLight(0xffffff, 1.5));
    const light = new DirectionalLight(0xffffff, 2);
    light.position.set(3, 6, 4);
    scene.add(light);
    const frame = worldScale ? modelFrame(bounds) : undefined;
    const camera = frame
      ? new OrthographicCamera(
          -frame.viewWidth / 2,
          frame.viewWidth / 2,
          frame.viewHeight / 2,
          -frame.viewHeight / 2,
          radius / 100,
          radius * 100,
        )
      : new PerspectiveCamera(35, 1, radius / 100, radius * 100);
    camera.position
      .copy(center)
      .add(new Vector3(1, worldScale ? Math.sqrt(2 / 3) : 0.8, 1).normalize().multiplyScalar(radius * 2.8));
    camera.lookAt(center);
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
    renderer = thumbnailRenderer ??= new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(frame?.width ?? 128, frame?.height ?? 128, false);
    if (renderer.getContext().isContextLost()) throw new Error('graphics context lost');
    renderer.render(scene, camera);
    if (renderer.getContext().isContextLost()) throw new Error('graphics context lost');
    return {
      image: renderer.domElement.toDataURL('image/png'),
      anchorX: frame?.anchorX ?? 64,
      anchorY: frame?.anchorY ?? 64,
      scale: frame?.scale ?? 1,
    };
  } catch (error) {
    if (renderer) {
      renderer.dispose();
      renderer.forceContextLoss();
      if (thumbnailRenderer === renderer) thumbnailRenderer = undefined;
      renderer = undefined;
    }
    throw error;
  } finally {
    if (renderer) {
      const used = renderer;
      idleTimer = setTimeout(() => {
        used.dispose();
        used.forceContextLoss();
        if (thumbnailRenderer === used) thumbnailRenderer = undefined;
        idleTimer = undefined;
      }, 30_000);
    }
    disposeModel(model);
  }
}

function disposeModel(model: import('three').Object3D): void {
  model.traverse((object) => {
    if (!('isMesh' in object) || !object.isMesh) return;
    const mesh = object as import('three').Mesh;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
      material.dispose();
    }
  });
}
