import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector3,
  type Camera,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';

import { editorProjection } from './editor-projection.js';

const block = () => new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());

function world(camera: Camera, ground?: number) {
  const scene = new Scene();
  const holder = new Group();
  const things = new Map<string, Object3D>();
  scene.add(holder);
  const add = (id: string, x: number, y: number, z: number, thing: Object3D = block()) => {
    thing.position.set(x, y, z);
    holder.add(thing);
    things.set(id, thing);
    return thing;
  };
  return { holder, things, add, view: editorProjection({ camera: () => camera, things: () => things, ground }) };
}

/** Seen from above at an angle, as a game with a fixed view has it. */
function angled() {
  const camera = new OrthographicCamera(-3, 3, 3, -3, 0.1, 100);
  camera.position.set(5, 7, 8);
  camera.lookAt(new Vector3(2, 0, 3));
  return camera;
}

/** Stands at the origin and looks along -z. */
const level = () => new PerspectiveCamera(60, 1, 0.1, 100);

describe('editorProjection', () => {
  it('finds the ground under a thing where the thing is on screen, and the thing there', () => {
    const { add, view } = world(angled());
    add('a', 2, 0, 3);
    const screen = view.worldToScreen('a')!;
    const point = view.screenToWorld(screen.x, screen.y)!;
    [2, 0, 3].forEach((value, axis) => expect(point[axis]).toBeCloseTo(value));
    expect(view.pick(screen.x, screen.y)).toEqual([{ kind: 'entity', id: 'a' }]);
  });

  it('picks only the nearest of two things, and looks past one that may not be edited', () => {
    const { add, view } = world(level());
    add('near', 0, 0, -3);
    add('far', 0, 0, -6);
    expect(view.pick(0.5, 0.5)).toEqual([{ kind: 'entity', id: 'near' }]);
    expect(view.pick(0.5, 0.5, (id) => id !== 'near')).toEqual([{ kind: 'entity', id: 'far' }]);
    expect(view.pick(0.5, 0.5, () => false)).toEqual([]);
  });

  // The editor would draw its ring over an empty part of the picture, or on the wrong thing.
  it('has no place on screen for a thing behind the camera, beside the picture, hidden or gone', () => {
    const { add, holder, view } = world(level());
    add('behind', 0, 0, 5);
    add('beside', 20, 0, -5);
    const hidden = add('hidden', 0, 0, -5);
    expect(view.worldToScreen('hidden')).not.toBeNull();
    hidden.visible = false;
    const shown = add('in-a-hidden-group', 0, 0, -5);
    for (const id of ['behind', 'beside', 'hidden', 'gone']) expect(view.worldToScreen(id)).toBeNull();
    expect(view.worldToScreen('in-a-hidden-group')).not.toBeNull();
    holder.parent!.visible = false;
    expect(view.worldToScreen('in-a-hidden-group')).toBeNull();
    expect(view.pick(0.5, 0.5)).toEqual([]);
    expect(shown.visible).toBe(true);
  });

  it('does not pick a thing by a part of it that is hidden', () => {
    const { add, view } = world(level());
    const part = block();
    add('a', 0, 0, -5, new Group().add(part));
    expect(view.pick(0.5, 0.5)).toEqual([{ kind: 'entity', id: 'a' }]);
    part.visible = false;
    expect(view.pick(0.5, 0.5)).toEqual([]);
  });

  // A game changes cameras between playing and editing.
  it('asks for the camera each time', () => {
    let camera: Camera = angled();
    const things = new Map<string, Object3D>([['a', block()]]);
    things.get('a')!.position.set(2, 0, 3);
    const view = editorProjection({ camera: () => camera, things: () => things });
    const before = view.worldToScreen('a')!;
    expect(before.x).toBeCloseTo(0.5);
    camera = angled();
    camera.position.x -= 1;
    expect(view.worldToScreen('a')!.x).toBeGreaterThan(before.x + 0.1);
  });

  it('follows a camera that rides on something', () => {
    const cart = new Group();
    const camera = level();
    cart.add(camera);
    const { add, view } = world(camera);
    add('a', 10, 0, -5);
    expect(view.worldToScreen('a')).toBeNull();
    cart.position.x = 10;
    expect(view.worldToScreen('a')!.x).toBeCloseTo(0.5);
  });

  it('has no ground in the sky', () => {
    const camera = level();
    camera.position.y = 2;
    const { view } = world(camera);
    expect(view.screenToWorld(0.5, 0.1)).toBeNull();
    expect(view.screenToWorld(0.5, 0.9)![1]).toBeCloseTo(0);
  });

  it('finds points on ground that is not at zero', () => {
    const { add, view } = world(angled(), 3);
    add('a', 2, 3, 3);
    const screen = view.worldToScreen('a')!;
    const point = view.screenToWorld(screen.x, screen.y)!;
    [2, 3, 3].forEach((value, axis) => expect(point[axis]).toBeCloseTo(value));
  });
});
