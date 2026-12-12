import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  NumberKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Texture,
  Vector3,
} from 'three';
import { describe, expect, it, vi } from 'vitest';

import { createPixelCharacters } from './system.js';

function fixture() {
  const model = new Group();
  const hand = new Bone();
  hand.name = 'Hand';
  model.add(hand, new Mesh(new BoxGeometry(1, 2, 1), new MeshBasicMaterial()));
  const clips = [
    new AnimationClip('walk', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 1])]),
    new AnimationClip('run', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 2])]),
    new AnimationClip('attack', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 3])]),
  ];
  return { scene: model, animations: clips };
}

function fakeScene() {
  const contexts: Array<{ drawImage: ReturnType<typeof vi.fn>; putImageData: ReturnType<typeof vi.fn> }> = [];
  const textures = new Map<
    string,
    { context: unknown; refresh: ReturnType<typeof vi.fn>; setFilter: ReturnType<typeof vi.fn> }
  >();
  const scene = {
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string, width: number, height: number) => {
        const context = {
          imageSmoothingEnabled: true,
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
          putImageData: vi.fn(),
        };
        contexts.push(context);
        const texture = { context, refresh: vi.fn(), setFilter: vi.fn() };
        textures.set(key, texture);
        return texture;
      },
      remove: (key: string) => textures.delete(key),
    },
    add: { sprite: vi.fn((_x: number, _y: number, key: string) => ({ key, destroy: vi.fn() })) },
  };
  return { scene, textures, contexts };
}

function fakeRenderer() {
  return {
    domElement: {} as HTMLCanvasElement,
    getContext: () => ({ getContextAttributes: () => ({ alpha: true }) }),
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    setClearColor: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    info: { memory: { geometries: 0, textures: 0 } },
  };
}

describe('pixel characters', () => {
  it('renders independently animated models into separate Phaser textures with one renderer', () => {
    const { scene, textures, contexts } = fakeScene();
    const renderer = fakeRenderer();
    const system = createPixelCharacters(scene as never, { renderer: renderer as never, cellSize: 4 });
    const source = fixture();
    const a = system.add({ key: 'one', gltf: source, palette: ['#ffffff'] });
    const b = system.add({ key: 'two', gltf: source, palette: ['#ffffff'] });
    a.play('walk');
    b.play('run');
    system.update(0.25);
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(
      contexts.every(
        (context) => context.drawImage.mock.calls.length === 1 && context.putImageData.mock.calls.length === 1,
      ),
    ).toBe(true);
    expect(textures.get('one')?.refresh).not.toHaveBeenCalled();
    expect(textures.get('one')?.setFilter).toHaveBeenCalledWith(1);
    expect(a.model.getObjectByName('Hand')?.position.x).toBeCloseTo(0.25);
    expect(b.model.getObjectByName('Hand')?.position.x).toBeCloseTo(0.5);
    expect(source.scene.getObjectByName('Hand')?.position.x).toBe(0);
    system.dispose();
    expect(textures.size).toBe(0);
    expect(renderer.dispose).not.toHaveBeenCalled();
  });

  it('crossfades walk to run to attack, rotates facing and swaps only managed hand equipment', () => {
    const { scene } = fakeScene();
    const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
    const character = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] });
    character.play('walk');
    system.update(0.2);
    character.play('run', { fadeSeconds: 0.4 });
    system.update(0.2);
    const hand = character.model.getObjectByName('Hand')!;
    expect(hand.position.x).toBeGreaterThan(0.2);
    expect(hand.position.x).toBeLessThan(0.8);
    character.play('attack', { fadeSeconds: 0.2, loop: false });
    system.update(0.1);
    expect(hand.position.x).toBeGreaterThan(0);
    character.setDirection('south-east');
    expect(character.facing).toBeCloseTo(Math.PI / 4);
    character.setFacing(-0.6);
    expect(character.facing).toBeCloseTo(-0.6);
    const sword = new Group();
    const axe = new Group();
    expect(character.swapMesh('Hand', sword)).toBeNull();
    expect(sword.parent).toBe(hand);
    expect(character.swapMesh('Hand', axe)).toBe(sword);
    expect(sword.parent).toBeNull();
    expect(axe.parent).toBe(hand);
    expect(() => character.swapMesh('missing', null)).toThrow(/bone/i);
    expect(() => character.play('missing')).toThrow(/clip/i);
    system.dispose();
  });

  it('rejects duplicate texture keys and invalid elapsed time, and releases owned textures', () => {
    const { scene, textures } = fakeScene();
    const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
    const character = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] });
    expect(() => system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] })).toThrow(/key/i);
    expect(() => system.update(-1)).toThrow(/time/i);
    character.dispose();
    expect(textures.has('hero')).toBe(false);
    expect(() => character.play('walk')).toThrow(/disposed/i);
    system.dispose();
  });
});

it('loads a generated skinned glTF and animates independent cloned skeletons', async () => {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const { createGltf } = await import('../gltf.js');
  const { proceduralRig } = await import('./fixture/rig.js');
  const source = proceduralRig();
  const bytes = await new GLTFExporter().parseAsync(source.scene, { binary: true, animations: source.animations });
  const gltf = await createGltf().decode(bytes as ArrayBuffer, 'procedural.glb');
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const first = system.add({ key: 'first', gltf, palette: ['#ffffff'] });
  const second = system.add({ key: 'second', gltf, palette: ['#ffffff'] });
  first.play('walk');
  second.play('run');
  system.update(0.125);
  const firstArm = first.model.getObjectByName('RightArm')!;
  const secondArm = second.model.getObjectByName('RightArm')!;
  expect(firstArm).not.toBe(secondArm);
  expect(firstArm.quaternion.x).not.toBeCloseTo(secondArm.quaternion.x, 3);
  const tool = new Group();
  first.swapMesh('Hand', tool);
  expect(tool.parent).toBe(first.model.getObjectByName('Hand'));
  expect(second.model.getObjectByName('Hand')!.children).not.toContain(tool);
  let disposeSkeleton = vi.fn();
  first.model.traverse((object) => {
    if ('isSkinnedMesh' in object && object.isSkinnedMesh)
      disposeSkeleton = vi.spyOn((object as import('three').SkinnedMesh).skeleton, 'dispose');
  });
  system.dispose();
  expect(disposeSkeleton).toHaveBeenCalledOnce();
});

it('releases resources loaded by the system, while leaving caller-provided models alone', async () => {
  const owned = fixture();
  const borrowed = fixture();
  const ownedMesh = owned.scene.children.find((child) => child instanceof Mesh) as Mesh;
  const borrowedMesh = borrowed.scene.children.find((child) => child instanceof Mesh) as Mesh;
  const bitmap = { close: vi.fn() };
  const map = new Texture();
  map.image = bitmap;
  (ownedMesh.material as MeshBasicMaterial).map = map;
  const disposeMap = vi.spyOn(map, 'dispose');
  const disposeOwned = vi.spyOn(ownedMesh.geometry, 'dispose');
  const disposeBorrowed = vi.spyOn(borrowedMesh.geometry, 'dispose');
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, {
    renderer: fakeRenderer() as never,
    cellSize: 4,
    loader: { loadAsync: vi.fn().mockResolvedValue({ ...owned, scenes: [owned.scene] }) } as never,
  });
  await system.load('hero.glb', { key: 'loaded', palette: ['#ffffff'] });
  system.add({ key: 'borrowed', gltf: borrowed, palette: ['#ffffff'] });
  system.dispose();
  expect(disposeOwned).toHaveBeenCalledOnce();
  expect(disposeMap).toHaveBeenCalledOnce();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(disposeBorrowed).not.toHaveBeenCalled();
});

it('cleans up a load that finishes after the system is disposed', async () => {
  const gltf = fixture();
  const mesh = gltf.scene.children.find((child) => child instanceof Mesh) as Mesh;
  const disposeGeometry = vi.spyOn(mesh.geometry, 'dispose');
  let resolve!: (value: unknown) => void;
  const pending = new Promise((done) => {
    resolve = done;
  });
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, {
    renderer: fakeRenderer() as never,
    cellSize: 4,
    loader: { loadAsync: () => pending } as never,
  });
  const loading = system.load('hero.glb', { key: 'late', palette: ['#ffffff'] });
  system.dispose();
  resolve({ ...gltf, scenes: [gltf.scene] });
  await expect(loading).rejects.toThrow(/disposed/i);
  expect(disposeGeometry).toHaveBeenCalledOnce();
});

it('restarts a completed one-shot clip when played again', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const hero = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] });
  hero.play('attack', { loop: false });
  system.update(1.1);
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(3);
  hero.play('attack', { loop: false });
  system.update(0.1);
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(0.3);
  system.dispose();
});

it('keeps the current pose when walk-to-run is interrupted by attack', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [0, 10, 20].map(
    (value, i) =>
      new AnimationClip(['walk', 'run', 'attack'][i]!, 1, [
        new NumberKeyframeTrack('Hand.position[x]', [0, 1], [value, value]),
      ]),
  );
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  const hand = hero.model.getObjectByName('Hand')!;
  hero.play('walk');
  system.update(0);
  hero.play('run', { fadeSeconds: 1 });
  system.update(0.25);
  expect(hand.position.x).toBeCloseTo(2.5);
  hero.play('attack', { fadeSeconds: 1 });
  system.update(0);
  expect(hand.position.x).toBeCloseTo(2.5);
  system.update(0.5);
  expect(hand.position.x).toBeCloseTo(11.25);
  system.dispose();
});

it('does not dispose a caller-owned skinned attachment', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const hero = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] });
  const garment = new SkinnedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
  garment.bind(new Skeleton([new Bone()]));
  const dispose = vi.spyOn(garment.skeleton, 'dispose');
  hero.swapMesh('Hand', garment);
  hero.dispose();
  expect(dispose).not.toHaveBeenCalled();
  expect(garment.parent).toBeNull();
  system.dispose();
});

it('allows extra framing for a long hand attachment', () => {
  const { scene } = fakeScene();
  const renderer = fakeRenderer();
  renderer.render.mockImplementation((scene3d, camera) => {
    scene3d.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
  });
  const system = createPixelCharacters(scene as never, { renderer: renderer as never, cellSize: 4 });
  const hero = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'], framingScale: 4 });
  const spear = new Mesh(new BoxGeometry(0.1, 4, 0.1), new MeshBasicMaterial());
  spear.position.y = 2;
  hero.swapMesh('Hand', spear);
  system.update(0);
  const camera = renderer.render.mock.calls[0]![1];
  const tip = spear.localToWorld(new Vector3(0, 2, 0)).project(camera);
  expect(Math.abs(tip.y)).toBeLessThan(1);
  system.dispose();
});

it('does not detach equipment transferred to another character when the first is disposed', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const one = system.add({ key: 'one', gltf: fixture(), palette: ['#ffffff'] });
  const two = system.add({ key: 'two', gltf: fixture(), palette: ['#ffffff'] });
  const sword = new Group();
  one.swapMesh('Hand', sword);
  two.swapMesh('Hand', sword);
  one.dispose();
  expect(sword.parent).toBe(two.model.getObjectByName('Hand'));
  system.dispose();
});

it('stops every fading action on an immediate transition', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [0, 10, 20].map(
    (value, i) =>
      new AnimationClip(['walk', 'run', 'attack'][i]!, 1, [
        new NumberKeyframeTrack('Hand.position[x]', [0, 1], [value, value]),
      ]),
  );
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  hero.play('walk');
  hero.play('run', { fadeSeconds: 1 });
  system.update(0.25);
  hero.play('attack');
  system.update(0);
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(20);
  system.dispose();
});

it('rejects an injected renderer without an alpha channel', () => {
  const { scene } = fakeScene();
  const renderer = fakeRenderer();
  renderer.getContext = () => ({ getContextAttributes: () => ({ alpha: false }) });
  expect(() => createPixelCharacters(scene as never, { renderer: renderer as never })).toThrow(/alpha/i);
});

it('keeps a completed attack pose when replaying it during its fade out', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [
    new AnimationClip('attack', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 10])]),
    new AnimationClip('walk', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [20, 20])]),
  ];
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  const hand = hero.model.getObjectByName('Hand')!;
  hero.play('attack', { loop: false });
  system.update(1.1);
  hero.play('walk', { fadeSeconds: 1 });
  system.update(0.5);
  expect(hand.position.x).toBeCloseTo(15);
  hero.play('attack', { loop: false, fadeSeconds: 1 });
  system.update(0);
  expect(hand.position.x).toBeCloseTo(15);
  system.dispose();
});

it('honors loop settings when a fading-out action becomes active again', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const hero = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'] });
  hero.play('attack');
  system.update(0.25);
  hero.play('run', { fadeSeconds: 1 });
  system.update(0.25);
  hero.play('attack', { fadeSeconds: 1, loop: false });
  system.update(1.2);
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(3);
  system.dispose();
});

it('expands the camera depth range with framing for equipment projecting toward it', () => {
  const { scene } = fakeScene();
  const renderer = fakeRenderer();
  renderer.render.mockImplementation((scene3d, camera) => {
    scene3d.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
  });
  const system = createPixelCharacters(scene as never, { renderer: renderer as never, cellSize: 4 });
  const hero = system.add({ key: 'hero', gltf: fixture(), palette: ['#ffffff'], framingScale: 10 });
  const spear = new Mesh(new BoxGeometry(0.1, 0.1, 8), new MeshBasicMaterial());
  spear.position.z = 4;
  hero.swapMesh('Hand', spear);
  system.update(0);
  const camera = renderer.render.mock.calls[0]![1];
  const tip = spear.localToWorld(new Vector3(0, 0, 4)).project(camera);
  expect(Math.abs(tip.z)).toBeLessThan(1);
  system.dispose();
});

it('leaves a globally cached image bitmap open for other glTF loads', async () => {
  const { Cache } = await import('three');
  const previousEnabled = Cache.enabled;
  const gltf = fixture();
  const bitmap = { close: vi.fn() };
  const map = new Texture();
  map.image = bitmap;
  (gltf.scene.children.find((child) => child instanceof Mesh) as Mesh).material = new MeshBasicMaterial({ map });
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, {
    renderer: fakeRenderer() as never,
    cellSize: 4,
    loader: { loadAsync: vi.fn().mockResolvedValue({ ...gltf, scenes: [gltf.scene] }) } as never,
  });
  Cache.enabled = true;
  Cache.add('image-bitmap:https://example.test/hero.png', bitmap);
  try {
    const character = await system.load('hero.glb', { key: 'hero', palette: ['#ffffff'] });
    character.dispose();
    expect(bitmap.close).not.toHaveBeenCalled();
  } finally {
    system.dispose();
    Cache.remove('image-bitmap:https://example.test/hero.png');
    Cache.enabled = previousEnabled;
  }
});

it('finishes an interrupted fade when immediately replaying a completed target', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [
    new AnimationClip('walk', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 0])]),
    new AnimationClip('attack', 0.1, [new NumberKeyframeTrack('Hand.position[x]', [0, 0.1], [10, 10])]),
  ];
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  const hand = hero.model.getObjectByName('Hand')!;
  hero.play('walk');
  hero.play('attack', { fadeSeconds: 1, loop: false });
  system.update(0.2);
  expect(hand.position.x).toBeCloseTo(2);
  hero.play('attack', { loop: false });
  system.update(0);
  expect(hand.position.x).toBeCloseTo(10);
  system.dispose();
});

it('lets an explicit zero fade finish a running transition immediately', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [
    new AnimationClip('walk', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 0])]),
    new AnimationClip('attack', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [10, 10])]),
  ];
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  hero.play('walk');
  hero.play('attack', { fadeSeconds: 1 });
  hero.play('attack', { fadeSeconds: 0 });
  system.update(0);
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(10);
  system.dispose();
});

it('does not restart a fade when the active target is requested repeatedly', () => {
  const { scene } = fakeScene();
  const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
  const gltf = fixture();
  gltf.animations = [
    new AnimationClip('walk', 10, [new NumberKeyframeTrack('Hand.position[x]', [0, 10], [0, 0])]),
    new AnimationClip('run', 10, [new NumberKeyframeTrack('Hand.position[x]', [0, 10], [10, 10])]),
  ];
  const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
  hero.play('walk');
  for (let i = 0; i < 100; i += 1) {
    hero.play('run', { fadeSeconds: 1 });
    system.update(0.01);
  }
  expect(hero.model.getObjectByName('Hand')!.position.x).toBeCloseTo(10);
  system.dispose();
});

it('bounds retained actions when short one-shots repeatedly interrupt long fades', () => {
  const spy = vi.spyOn(AnimationMixer.prototype, 'clipAction');
  try {
    const { scene } = fakeScene();
    const system = createPixelCharacters(scene as never, { renderer: fakeRenderer() as never, cellSize: 4 });
    const gltf = fixture();
    gltf.animations = [
      new AnimationClip('walk', 1, [new NumberKeyframeTrack('Hand.position[x]', [0, 1], [0, 0])]),
      new AnimationClip('attack', 0.01, [new NumberKeyframeTrack('Hand.position[x]', [0, 0.01], [10, 10])]),
    ];
    const hero = system.add({ key: 'hero', gltf, palette: ['#ffffff'] });
    hero.play('walk');
    for (let i = 0; i < 200; i += 1) {
      hero.play('attack', { fadeSeconds: 1, loop: false });
      system.update(0.03);
      hero.play('walk', { fadeSeconds: 1 });
      system.update(0.03);
    }
    const mixer = spy.mock.results[0]!.value.getMixer() as AnimationMixer & { _actions: unknown[] };
    expect(mixer._actions.length).toBeLessThanOrEqual(32);
    system.dispose();
  } finally {
    spy.mockRestore();
  }
});
