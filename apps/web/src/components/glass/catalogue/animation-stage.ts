import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { apiResourceCredentials, apiUrl } from '../../../lib/api/origin';
import { loadModel } from './load-model';
import { clipTime } from './playback-clock';

function disposeRig(rig: THREE.Object3D): void {
  const textures = new Set<THREE.Texture>();
  rig.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      Object.values(material).forEach((value: unknown) => {
        if (value instanceof THREE.Texture) textures.add(value);
      });
      material.dispose();
    });
  });
  textures.forEach((texture) => texture.dispose());
}

/** Use the neutral mannequin finish while preserving the source model and game-hero materials. */
export function neutralizeMannequin(rig: THREE.Object3D): void {
  rig.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if ('color' in material && material.color instanceof THREE.Color)
        material.color.set(
          getComputedStyle(document.documentElement).getPropertyValue('--catalogue-mannequin').trim() || 'gray',
        );
    }
  });
}

/** Clips with named tracks can be reused only when the target contains those nodes. */
export function assertCompatibleClip(target: THREE.Object3D, clip: THREE.AnimationClip): void {
  const names = new Set<string>();
  target.traverse((object) => names.add(object.name));
  for (const track of clip.tracks) {
    const binding = THREE.PropertyBinding.parseTrackName(track.name);
    if (binding.objectName === 'bones') {
      const owner = (
        binding.nodeName ? THREE.PropertyBinding.findNode(target, binding.nodeName) : target
      ) as THREE.SkinnedMesh | null;
      if (!owner?.skeleton?.getBoneByName(binding.objectIndex))
        throw new Error(`Target rig is missing animation node: ${binding.objectIndex}`);
      continue;
    }
    const node = binding.nodeName;
    if (node && !names.has(node)) throw new Error(`Target rig is missing animation node: ${node}`);
  }
}

/** Map declared glTF resources to authenticated URLs and block other network requests. */
export function resourceResolver(
  source: string,
  rigSource: string | undefined,
  resources: readonly { path: string; url: string }[],
  rigResources: readonly { path: string; url: string }[] = [],
) {
  const sourceUrl = new URL(source, window.location.href);
  const rigUrl = rigSource ? new URL(rigSource, window.location.href).href : undefined;
  const allowed = new Map(resources.map((resource) => [new URL(resource.path, sourceUrl).href, resource.url]));
  if (rigUrl) for (const resource of rigResources) allowed.set(new URL(resource.path, rigUrl).href, resource.url);
  return (requested: string) => {
    if (requested.startsWith('data:') || requested.startsWith('blob:')) return requested;
    const absolute = new URL(requested, window.location.href).href;
    if (absolute === sourceUrl.href || absolute === rigUrl) return requested;
    return allowed.get(absolute) ?? apiUrl('/api/catalog/unavailable-resource');
  };
}

/** One independently posed view of a loaded rig. The caller owns the shared playhead. */
export class AnimationStage {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1000);
  private rig?: THREE.Object3D;
  private mixer?: THREE.AnimationMixer;
  private action?: THREE.AnimationAction;
  private clips: THREE.AnimationClip[] = [];
  private retargeted = false;
  private disposed = false;
  private generation = 0;
  private width = 0;
  private height = 0;
  private center = new THREE.Vector3();
  private home = { position: new THREE.Vector3(), turn: 0 };
  private size = new THREE.Vector3(1, 1, 1);
  private floor?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private side?: THREE.Vector3;

  private releaseRig(): void {
    this.mixer?.stopAllAction();
    if (!this.rig) return;
    this.scene.remove(this.rig);
    disposeRig(this.rig);
    this.rig = undefined;
    this.mixer = undefined;
    this.action = undefined;
    this.clips = [];
  }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly framing = 1.3,
    private readonly verticalOffset = 0,
    private readonly cameraElevation = 0.08,
    ground = false,
    private readonly neutralMannequin = false,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(3, 5, 4);
    this.scene.add(light);
    if (ground) {
      this.floor = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ color: 0x474c51, side: THREE.DoubleSide }),
      );
      this.floor.rotation.x = -Math.PI / 2;
      this.floor.rotation.z = Math.PI / 4;
      this.floor.visible = false;
      this.scene.add(this.floor);
    }
  }

  async load(
    url: string,
    clipName?: string,
    rigSource?: string,
    resources: readonly { path: string; url: string }[] = [],
    rigResources: readonly { path: string; url: string }[] = [],
    fallbackRigSource?: string,
    format?: string,
  ): Promise<string | undefined> {
    if (this.disposed) return;
    const generation = ++this.generation;
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(resourceResolver(url, rigSource ?? fallbackRigSource, resources, rigResources));
    const loader = new GLTFLoader(manager);
    if (apiResourceCredentials(url) === 'use-credentials')
      loader.setWithCredentials(true).setCrossOrigin('use-credentials');
    const gltf = await loadModel(loader, url, format);
    let target = gltf.scene;
    if (this.disposed || generation !== this.generation) {
      disposeRig(gltf.scene);
      return;
    }
    const modelSource =
      rigSource ??
      (fallbackRigSource && new THREE.Box3().setFromObject(target).isEmpty() ? fallbackRigSource : undefined);
    if (modelSource && modelSource !== url) {
      try {
        target = (await loader.loadAsync(modelSource)).scene;
      } catch (error) {
        disposeRig(gltf.scene);
        throw error;
      }
    }
    if (this.disposed || generation !== this.generation) {
      disposeRig(gltf.scene);
      if (target !== gltf.scene) disposeRig(target);
      return;
    }
    const clip = clipName === undefined ? undefined : gltf.animations.find((item) => item.name === clipName);
    if (clipName !== undefined && !clip) {
      disposeRig(gltf.scene);
      if (target !== gltf.scene) disposeRig(target);
      throw new Error(`Animation clip not found: ${clipName}`);
    }
    if (clip && target !== gltf.scene) {
      try {
        assertCompatibleClip(target, clip);
      } catch (error) {
        disposeRig(gltf.scene);
        disposeRig(target);
        throw error;
      }
    }
    if (target !== gltf.scene) disposeRig(gltf.scene);
    if (this.neutralMannequin && target === gltf.scene) neutralizeMannequin(target);
    this.releaseRig();
    this.rig = target;
    this.clips = gltf.animations;
    this.retargeted = target !== gltf.scene;
    this.scene.add(this.rig);
    if (clip) {
      this.mixer = new THREE.AnimationMixer(this.rig);
      this.action = this.playClip(clip);
    }
    const bounds = new THREE.Box3().setFromObject(this.rig);
    if (bounds.isEmpty()) {
      this.releaseRig();
      throw new Error('Model has no visible geometry');
    }
    this.center = bounds.getCenter(new THREE.Vector3());
    this.size = bounds.getSize(new THREE.Vector3());
    this.home = { position: this.rig.position.clone(), turn: this.rig.rotation.y };
    const height = Math.max(this.size.x, this.size.y, this.size.z, 0.1);
    if (this.floor) {
      this.floor.position.set(this.center.x, bounds.min.y - height * 0.01, this.center.z);
      this.floor.scale.set(height * 5, height * 5, 1);
      this.floor.visible = true;
    }
    this.camera.near = height / 100;
    this.camera.far = height * 100;
    this.frameCamera();
    return modelSource;
  }

  private playClip(clip: THREE.AnimationClip): THREE.AnimationAction {
    const action = this.mixer!.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    return action.play();
  }

  /** Read one pose from the already decoded model before the caller draws the live playhead. */
  capturePose(name: string, thumbnail: HTMLCanvasElement): string | undefined {
    const clip = this.clips.find((item) => item.name === name);
    const context = thumbnail.getContext('2d');
    if (!clip || !context || !this.rig || !this.action) return;
    if (this.retargeted) {
      try {
        assertCompatibleClip(this.rig, clip);
      } catch {
        return;
      }
    }
    const previous = this.action;
    previous.stop();
    this.action = this.playClip(clip);
    try {
      this.render(clip.duration * 0.5, false);
      const side = Math.min(this.canvas.width, this.canvas.height);
      const x = (this.canvas.width - side) / 2;
      const y = (this.canvas.height - side) / 2;
      context.clearRect(0, 0, thumbnail.width, thumbnail.height);
      context.drawImage(this.canvas, x, y, side, side, 0, 0, thumbnail.width, thumbnail.height);
      return thumbnail.toDataURL('image/webp');
    } catch {
      // A thumbnail readback can fail while the live WebGL preview still works.
      return;
    } finally {
      this.action.stop();
      this.action = previous.play();
    }
  }

  /** Turn the model around its own middle: the origin of many files lies beside it, or far away. */
  setRotation(radians: number): void {
    if (!this.rig) return;
    const middle = this.home.position.clone().sub(this.center);
    middle.applyAxisAngle(THREE.Object3D.DEFAULT_UP, radians - this.home.turn);
    this.rig.position.copy(middle.add(this.center));
    this.rig.rotation.y = radians;
  }

  setZoom(zoom: number): void {
    this.camera.zoom = zoom;
    this.camera.updateProjectionMatrix();
  }

  /** Look from this side, and from far enough to see all of a model of any shape, instead of by the framing. */
  lookFrom(x: number, y: number, z: number): void {
    this.side = new THREE.Vector3(x, y, z).normalize();
  }

  /** The seconds its clip takes; none without one. */
  get duration(): number {
    return this.action?.getClip().duration ?? 0;
  }

  private frameCamera(): void {
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    if (this.side) {
      this.camera.position.copy(this.center).addScaledVector(this.side, this.size.length() / 2 / Math.sin(half));
      this.camera.lookAt(this.center);
      this.camera.updateProjectionMatrix();
      return;
    }
    const tangent = Math.tan(half);
    const distance = Math.max(
      this.size.y / (2 * tangent),
      this.size.x / (2 * tangent * this.camera.aspect),
      this.size.z,
      0.1,
    );
    const target = this.center.clone().add(new THREE.Vector3(0, this.size.y * this.verticalOffset, 0));
    this.camera.position
      .copy(target)
      .add(new THREE.Vector3(0, this.size.y * this.cameraElevation, distance * this.framing));
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
  }

  render(elapsed: number, loop: boolean): void {
    if (this.disposed) return;
    if (this.action && this.mixer) {
      this.action.paused = false;
      this.mixer.setTime(clipTime(elapsed, this.action.getClip().duration, loop));
    }
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.frameCamera();
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.releaseRig();
    this.floor?.geometry.dispose();
    this.floor?.material.dispose();
    this.renderer.dispose();
  }
}
