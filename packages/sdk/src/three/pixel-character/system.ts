import type Phaser from 'phaser';
import {
  AmbientLight,
  AnimationMixer,
  Box3,
  Cache,
  DirectionalLight,
  Group,
  LoopOnce,
  LoopRepeat,
  OrthographicCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type AnimationAction,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { createGltf } from '../gltf.js';
import { createPixelPass, type PixelPassOptions } from './pixel-pass.js';

export type IsoDirection =
  'south' | 'south-east' | 'east' | 'north-east' | 'north' | 'north-west' | 'west' | 'south-west';
const DIRECTIONS: readonly IsoDirection[] = [
  'south',
  'south-east',
  'east',
  'north-east',
  'north',
  'north-west',
  'west',
  'south-west',
];
type CharacterModel = Pick<GLTF, 'scene' | 'animations'>;

export interface PixelCharacterOptions extends PixelPassOptions {
  key: string;
  gltf: CharacterModel;
  x?: number;
  y?: number;
  /** Multiplier on the bind-pose bounding radius; increase for large equipment or motions. */
  framingScale?: number;
}

export interface PixelCharacter {
  readonly sprite: Phaser.GameObjects.Sprite;
  /** An independently cloned rig. Its geometry and materials remain shared with the source. */
  readonly model: Object3D;
  readonly facing: number;
  play(name: string, options?: { fadeSeconds?: number; loop?: boolean }): void;
  setFacing(radians: number): void;
  setDirection(direction: IsoDirection): void;
  swapMesh(boneName: string, mesh: Object3D | null): Object3D | null;
  dispose(): void;
}

export interface PixelCharacterSystemOptions {
  cellSize?: number;
  renderSize?: number;
  /** A supplied renderer stays owned by the caller. */
  renderer?: WebGLRenderer;
  /** Supply a configured loader for extensions such as Draco or KTX2. */
  loader?: Pick<GLTFLoader, 'loadAsync'>;
}

export interface PixelCharacterSystem {
  add(options: PixelCharacterOptions): PixelCharacter;
  load(url: string, options: Omit<PixelCharacterOptions, 'gltf'>): Promise<PixelCharacter>;
  update(seconds: number): void;
  stats(): { characters: number; canvasBytes: number; geometries: number; textures: number };
  dispose(): void;
}

/** Resources loaded by this system are owned by it, unlike caller-supplied glTFs. */
function disposeLoaded(gltf: GLTF): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const bitmaps = new Set<{ close(): void }>();
  for (const root of gltf.scenes)
    root.traverse((object) => {
      if (!('isMesh' in object) || !object.isMesh) return;
      const mesh = object as import('three').Mesh;
      geometries.add(mesh.geometry);
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    });
  for (const material of materials) {
    for (const value of Object.values(material) as unknown[]) {
      if (value && typeof value === 'object' && 'isTexture' in value && value.isTexture) textures.add(value as Texture);
    }
    material.dispose();
  }
  for (const texture of textures) {
    const image: unknown = texture.source.data;
    if (image && typeof image === 'object' && 'close' in image && typeof image.close === 'function')
      bitmaps.add(image as { close(): void });
    texture.dispose();
  }
  // ImageBitmapLoader may share an image through Three's process-wide cache.
  const cached = new Set(Object.values(Cache.files as Record<string, unknown>));
  for (const bitmap of bitmaps) if (!cached.has(bitmap)) bitmap.close();
  for (const geometry of geometries) geometry.dispose();
}

/** One offscreen renderer is shared by all characters in a Phaser scene. */
export function createPixelCharacters(
  phaser: Phaser.Scene,
  options: PixelCharacterSystemOptions = {},
): PixelCharacterSystem {
  const cellSize = options.cellSize ?? 128;
  const renderSize = options.renderSize ?? cellSize * 2;
  if (!Number.isInteger(cellSize) || cellSize < 1 || !Number.isInteger(renderSize) || renderSize < cellSize)
    throw new Error('Pixel character render and cell sizes must be positive integers, with renderSize >= cellSize');
  const renderer =
    options.renderer ?? new WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (options.renderer && !renderer.getContext().getContextAttributes()?.alpha)
    throw new Error('Pixel character renderer requires an alpha-enabled WebGL context');
  renderer.setPixelRatio(1);
  renderer.setSize(renderSize, renderSize, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new Scene();
  scene.add(new AmbientLight(0xffffff, 1.3));
  const light = new DirectionalLight(0xffffff, 2);
  light.position.set(3, 5, 4);
  scene.add(light);
  const entries = new Set<{ update(seconds: number): void; dispose(): void }>();
  let disposed = false;
  const assertLive = () => {
    if (disposed) throw new Error('Pixel character system is disposed');
  };

  function add(input: PixelCharacterOptions, release?: () => void): PixelCharacter {
    assertLive();
    if (!input.key || phaser.textures.exists(input.key))
      throw new Error(`Pixel character texture key already exists or is empty: ${input.key}`);
    const pass = createPixelPass(input);
    const model = clone(input.gltf.scene);
    const bounds = new Box3().setFromObject(model);
    if (bounds.isEmpty()) throw new Error('Pixel character model has no visible geometry to frame');
    const center = bounds.getCenter(new Vector3());
    const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.1);
    const centered = new Group();
    centered.position.copy(center).multiplyScalar(-1);
    centered.add(model);
    const root = new Group();
    root.add(centered);
    const framingScale = input.framingScale ?? 1.25;
    if (!Number.isFinite(framingScale) || framingScale <= 0) throw new Error('Framing scale must be positive');
    const half = radius * framingScale;
    const camera = new OrthographicCamera(-half, half, half, -half, 0.01, half * 20 + 10);
    camera.position.set(0, half * 2, half * 4);
    camera.lookAt(0, 0, 0);
    const mixer = new AnimationMixer(model);
    const clips = new Map<string, AnimationClip>(input.gltf.animations.map((clip) => [clip.name, clip]));
    const texture = phaser.textures.createCanvas(input.key, cellSize, cellSize);
    if (!texture) throw new Error(`Could not create texture: ${input.key}`);
    let sprite: Phaser.GameObjects.Sprite;
    try {
      sprite = phaser.add.sprite(input.x ?? 0, input.y ?? 0, input.key);
    } catch (error) {
      phaser.textures.remove(input.key);
      throw error;
    }
    const ctx = texture.context;
    ctx.imageSmoothingEnabled = false;
    const attached = new Map<string, Object3D>();
    let current: AnimationAction | undefined;
    const actions = new Map<string, AnimationAction>();
    const weights = new Map<AnimationAction, number>();
    let fade:
      { from: Map<AnimationAction, number>; target: AnimationAction; elapsed: number; duration: number } | undefined;
    let dead = false;
    const discard = (action: AnimationAction) => {
      action.stop();
      mixer.uncacheAction(action.getClip(), model);
      if (actions.get(action.getClip().name) === action) actions.delete(action.getClip().name);
    };
    const assertCharacter = () => {
      if (dead) throw new Error('Pixel character is disposed');
    };
    const entry = {
      update(seconds: number) {
        if (fade) {
          fade.elapsed += seconds;
          const progress = Math.min(1, fade.elapsed / fade.duration);
          for (const [action, from] of fade.from) {
            const target = action === fade.target ? 1 : 0;
            const weight = from + (target - from) * progress;
            action.setEffectiveWeight(weight);
            weights.set(action, weight);
          }
          if (progress === 1) {
            for (const [action, weight] of weights)
              if (weight === 0) {
                discard(action);
                weights.delete(action);
              }
            fade = undefined;
          }
        }
        mixer.update(seconds);
        scene.add(root);
        try {
          renderer.render(scene, camera);
        } finally {
          scene.remove(root);
        }
        ctx.clearRect(0, 0, cellSize, cellSize);
        ctx.drawImage(renderer.domElement, 0, 0, renderSize, renderSize, 0, 0, cellSize, cellSize);
        const image = ctx.getImageData(0, 0, cellSize, cellSize);
        pass(image.data, cellSize, cellSize);
        ctx.putImageData(image, 0, 0);
        // Phaser 4's setFilter uploads the current canvas in WebGL and sets NEAREST (1).
        // In Canvas mode the texture already refers to that canvas. Avoid a second upload via refresh().
        texture.setFilter(1);
      },
      dispose() {
        if (dead) return;
        dead = true;
        mixer.stopAllAction();
        mixer.uncacheRoot(model);
        for (const [boneName, object] of attached) {
          if (object.parent === model.getObjectByName(boneName)) object.removeFromParent();
        }
        const skeletons = new Set<import('three').Skeleton>();
        model.traverse((object) => {
          if ('isSkinnedMesh' in object && object.isSkinnedMesh)
            skeletons.add((object as import('three').SkinnedMesh).skeleton);
        });
        for (const skeleton of skeletons) skeleton.dispose();
        entries.delete(entry);
        sprite.destroy();
        phaser.textures.remove(input.key);
        release?.();
      },
    };
    const character: PixelCharacter = {
      sprite,
      model,
      get facing() {
        return root.rotation.y;
      },
      play(name, settings = {}) {
        assertCharacter();
        const clip = clips.get(name);
        if (!clip) throw new Error(`Unknown animation clip: ${name}`);
        const duration = settings.fadeSeconds ?? 0;
        if (!Number.isFinite(duration) || duration < 0) throw new Error('Fade time must be non-negative');
        let next = actions.get(name) ?? mixer.clipAction(clip);
        // A clamped one-shot can still contribute to an outgoing blend. Restart a separate
        // action so its current pose stays intact while the restarted clip fades in.
        if (!next.isRunning() && (weights.get(next) ?? 0) > 0 && duration > 0) next = mixer.clipAction(clip.clone());
        actions.set(name, next);
        next.setLoop(settings.loop === false ? LoopOnce : LoopRepeat, settings.loop === false ? 1 : Infinity);
        next.clampWhenFinished = settings.loop === false;
        if (next === current && next.isRunning() && settings.fadeSeconds !== 0) return;
        if (!next.isRunning()) {
          next
            .reset()
            .setEffectiveTimeScale(1)
            .setEffectiveWeight(weights.get(next) ?? 0);
          next.play();
        }
        if (duration === 0 || weights.size === 0) {
          for (const action of weights.keys()) if (action !== next) discard(action);
          weights.clear();
          weights.set(next, 1);
          next.setEffectiveWeight(1);
          fade = undefined;
        } else {
          if (!weights.has(next)) weights.set(next, 0);
          // Very frequent one-shot interruptions can otherwise retain an unbounded number of
          // fading actions. Drop the least-contributing poses and renormalize their remainder.
          if (weights.size > 32) {
            const outgoing = [...weights].filter(([action]) => action !== next).sort((a, b) => a[1] - b[1]);
            while (weights.size > 32) {
              const [action] = outgoing.shift()!;
              weights.delete(action);
              discard(action);
            }
            const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0);
            if (total > 0)
              for (const [action, weight] of weights) {
                const normalized = weight / total;
                weights.set(action, normalized);
                action.setEffectiveWeight(normalized);
              }
          }
          fade = { from: new Map(weights), target: next, elapsed: 0, duration };
        }
        current = next;
      },
      setFacing(radians) {
        assertCharacter();
        if (!Number.isFinite(radians)) throw new Error('Facing must be a finite angle');
        root.rotation.y = radians;
      },
      setDirection(direction) {
        const index = DIRECTIONS.indexOf(direction);
        if (index < 0) throw new Error(`Unknown direction: ${direction}`);
        character.setFacing((index * Math.PI) / 4);
      },
      swapMesh(boneName, mesh) {
        assertCharacter();
        const bone = model.getObjectByName(boneName);
        if (!bone || !('isBone' in bone) || !bone.isBone) throw new Error(`Unknown bone: ${boneName}`);
        const saved = attached.get(boneName);
        const previous = saved?.parent === bone ? saved : null;
        if (saved && !previous) attached.delete(boneName);
        if (mesh === previous) return previous;
        for (let parent: Object3D | null = bone; parent; parent = parent.parent) {
          if (parent === mesh) throw new Error('Equipment cannot contain its target bone');
        }
        for (const [name, object] of attached) if (object === mesh) attached.delete(name);
        previous?.removeFromParent();
        attached.delete(boneName);
        if (mesh) {
          bone.add(mesh);
          attached.set(boneName, mesh);
        }
        return previous;
      },
      dispose: entry.dispose,
    };
    entries.add(entry);
    return character;
  }

  return {
    add,
    async load(url, input) {
      assertLive();
      const loader = options.loader ?? createGltf(renderer).loader;
      const gltf = await loader.loadAsync(url);
      try {
        return add({ ...input, gltf }, () => disposeLoaded(gltf));
      } catch (error) {
        disposeLoaded(gltf);
        throw error;
      }
    },
    update(seconds) {
      assertLive();
      if (!Number.isFinite(seconds) || seconds < 0)
        throw new Error('Elapsed time must be a non-negative finite number');
      for (const entry of entries) entry.update(seconds);
    },
    stats() {
      return {
        characters: entries.size,
        canvasBytes: entries.size * cellSize * cellSize * 4 + renderSize * renderSize * 4,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
    },
    dispose() {
      if (disposed) return;
      for (const entry of [...entries]) entry.dispose();
      if (!options.renderer) renderer.dispose();
      disposed = true;
    },
  };
}
