import type Phaser from 'phaser';
import { describe, expect, it } from 'vitest';

import { screenOverlays } from '../overlays.js';
import { createFocus } from './create.js';
import { DEFAULT_FOCUS } from './schema.js';

interface FakeFilter {
  active: boolean;
  x?: number;
  steps?: number;
  quality?: number;
  colorMatrix?: { set(values: number[]): void };
}

function layer(depth: number, y = 180) {
  const list: FakeFilter[] = [];
  const object = {
    depth,
    y,
    parentContainer: null as unknown,
    filters: null as null | { internal: object },
    enableFilters() {
      object.filters ??= {
        internal: {
          addBlur: () => (list.push({ active: true, x: 0 }), list.at(-1)),
          addColorMatrix: () => (list.push({ active: true, colorMatrix: { set() {} } }), list.at(-1)),
          remove: (filter: FakeFilter) => list.splice(list.indexOf(filter), 1),
        },
      };
    },
  };
  return { object, list };
}

function scene(...objects: object[]) {
  return {
    renderer: { gl: {} },
    children: { list: objects },
    cameras: { main: { height: 360 } },
  } as unknown as Phaser.Scene;
}

it('blurs objects nested beside the hero without filtering their shared containers', () => {
  const far = layer(0);
  const hero = layer(50);
  const near = layer(100);
  const inner = Object.assign(layer(0).object, { list: [hero.object, near.object] });
  const world = Object.assign(layer(0).object, { list: [far.object, inner] });
  hero.object.parentContainer = inner;
  near.object.parentContainer = inner;
  inner.parentContainer = world;
  far.object.parentContainer = world;

  const focus = createFocus({ phaser: { scene: scene(world), hero: hero.object as never } }, DEFAULT_FOCUS);
  focus.update(0);
  expect(world.filters).toBeNull();
  expect(inner.filters).toBeNull();
  expect(hero.object.filters).toBeNull();
  expect(far.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  expect(near.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  focus.dispose();
  expect(far.list).toHaveLength(0);
  expect(near.list).toHaveLength(0);
});

it('bounds active blur filters at the minimal tier while keeping the hero crisp', () => {
  const layers = Array.from({ length: 20 }, (_, depth) => layer(depth));
  const hero = layer(20);
  const focus = createFocus(
    { phaser: { scene: scene(...layers.map(({ object }) => object), hero.object), hero: hero.object as never } },
    { ...DEFAULT_FOCUS, quality: 'minimal' },
  );
  focus.update(0);
  const blurred = layers.filter(({ list }) => list.some((filter) => filter.x !== undefined && filter.active));
  expect(blurred.length).toBeGreaterThan(0);
  expect(blurred.length).toBeLessThanOrEqual(6);
  expect(hero.object.filters).toBeNull();
  focus.setQuality('high');
  focus.update(16);
  expect(
    layers.filter(({ list }) => list.some((filter) => filter.x !== undefined && filter.active)).length,
  ).toBeGreaterThan(6);
  focus.setQuality('minimal');
  focus.update(32);
  expect(
    layers.filter(({ list }) => list.some((filter) => filter.x !== undefined && filter.active)).length,
  ).toBeLessThanOrEqual(6);
  focus.dispose();
});

it('uses the draw order of separate containers when their children have equal local depths', () => {
  const far = layer(0);
  const hero = layer(0);
  const near = layer(0);
  const background = Object.assign(layer(0).object, { list: [far.object] });
  const actors = Object.assign(layer(50).object, { list: [hero.object] });
  const foreground = Object.assign(layer(100).object, { list: [near.object] });
  far.object.parentContainer = background;
  hero.object.parentContainer = actors;
  near.object.parentContainer = foreground;
  const focus = createFocus(
    { phaser: { scene: scene(background, actors, foreground), hero: hero.object as never } },
    DEFAULT_FOCUS,
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  expect(near.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('keeps root order above local depths while retaining bands within each root', () => {
  const far = layer(-100);
  const background = layer(100);
  const hero = layer(0);
  const foreground = layer(10);
  const backGroup = Object.assign(layer(0).object, { list: [far.object, background.object] });
  const heroGroup = Object.assign(layer(50).object, { list: [hero.object] });
  const frontGroup = Object.assign(layer(100).object, { list: [foreground.object] });
  far.object.parentContainer = backGroup;
  background.object.parentContainer = backGroup;
  hero.object.parentContainer = heroGroup;
  foreground.object.parentContainer = frontGroup;
  const focus = createFocus(
    { phaser: { scene: scene(backGroup, heroGroup, frontGroup), hero: hero.object as never } },
    DEFAULT_FOCUS,
    { haze: { color: '#ffffff', distance: 60 } },
  );
  focus.update(0);
  expect(background.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(foreground.list.find((filter) => filter.colorMatrix)?.active ?? false).toBe(false);
  expect(far.list.find((filter) => filter.x !== undefined)!.x).toBeGreaterThan(
    background.list.find((filter) => filter.x !== undefined)!.x!,
  );
  expect(hero.object.filters).toBeNull();
  backGroup.depth = 150;
  frontGroup.depth = -50;
  focus.update(16);
  expect(foreground.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(background.list.find((filter) => filter.colorMatrix)?.active ?? false).toBe(false);
  focus.dispose();
});

it('keeps subgroup order inside a shared world container and retains sibling bands', () => {
  const far = layer(-100);
  const background = layer(100);
  const hero = layer(0);
  const foreground = layer(10);
  const backGroup = Object.assign(layer(0).object, { list: [far.object, background.object] });
  const heroGroup = Object.assign(layer(50).object, { list: [hero.object] });
  const frontGroup = Object.assign(layer(100).object, { list: [foreground.object] });
  const world = Object.assign(layer(0).object, { list: [backGroup, heroGroup, frontGroup] });
  far.object.parentContainer = backGroup;
  background.object.parentContainer = backGroup;
  hero.object.parentContainer = heroGroup;
  foreground.object.parentContainer = frontGroup;
  backGroup.parentContainer = heroGroup.parentContainer = frontGroup.parentContainer = world;
  const focus = createFocus({ phaser: { scene: scene(world), hero: hero.object as never } }, DEFAULT_FOCUS, {
    haze: { color: '#ffffff', distance: 60 },
  });
  focus.update(0);
  expect(background.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(foreground.list.find((filter) => filter.colorMatrix)?.active ?? false).toBe(false);
  expect(far.list.find((filter) => filter.x !== undefined)!.x).toBeGreaterThan(
    background.list.find((filter) => filter.x !== undefined)!.x!,
  );
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('keeps nested subgroups ordered within a projected root', () => {
  const far = layer(100);
  const close = layer(-100);
  const farGroup = Object.assign(layer(0).object, { list: [far.object] });
  const closeGroup = Object.assign(layer(50).object, { list: [close.object] });
  const background = Object.assign(layer(0).object, { list: [farGroup, closeGroup] });
  far.object.parentContainer = farGroup;
  close.object.parentContainer = closeGroup;
  farGroup.parentContainer = closeGroup.parentContainer = background;
  const hero = layer(50);
  const near = layer(100);
  const focus = createFocus(
    { phaser: { scene: scene(background, hero.object, near.object), hero: hero.object as never } },
    DEFAULT_FOCUS,
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)!.x).toBeGreaterThan(
    close.list.find((filter) => filter.x !== undefined)!.x!,
  );
  focus.dispose();
});

it('treats Phaser Layer display lists as ancestors when ranking their children', () => {
  const far = layer(100);
  const hero = layer(50);
  const near = layer(10);
  const background = Object.assign(layer(0).object, { type: 'Layer', list: [far.object] });
  const foreground = Object.assign(layer(100).object, { type: 'Layer', list: [near.object] });
  Object.assign(far.object, { displayList: background });
  Object.assign(near.object, { displayList: foreground });
  const focus = createFocus(
    { phaser: { scene: scene(background, hero.object, foreground), hero: hero.object as never } },
    DEFAULT_FOCUS,
    { haze: { color: '#ffffff', distance: 60 } },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(near.list.find((filter) => filter.colorMatrix)?.active ?? false).toBe(false);
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('respects display-list order for container roots tied with a top-level hero', () => {
  const far = layer(100);
  const hero = layer(50);
  const near = layer(-100);
  const background = Object.assign(layer(50).object, { list: [far.object] });
  const foreground = Object.assign(layer(50).object, { list: [near.object] });
  far.object.parentContainer = background;
  near.object.parentContainer = foreground;
  const focus = createFocus(
    { phaser: { scene: scene(background, hero.object, foreground), hero: hero.object as never } },
    DEFAULT_FOCUS,
    { haze: { color: '#ffffff', distance: 60 } },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(near.list.find((filter) => filter.colorMatrix)?.active ?? false).toBe(false);
  focus.dispose();
});

it('updates a nested layer when its container moves between depth bands', () => {
  const far = layer(0);
  const moving = layer(0);
  const group = Object.assign(layer(10).object, { list: [moving.object] });
  moving.object.parentContainer = group;
  const hero = layer(50);
  const near = layer(100);
  const focus = createFocus(
    { phaser: { scene: scene(far.object, group, hero.object, near.object), hero: hero.object as never } },
    { ...DEFAULT_FOCUS, smoothing: 0 },
  );
  focus.update(0);
  const blur = moving.list.find((filter) => filter.x !== undefined)!;
  expect(blur.active).toBe(true);
  group.depth = 50;
  focus.update(16);
  expect(blur.active).toBe(false);
  group.depth = 90;
  focus.update(32);
  expect(blur.active).toBe(true);
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('keeps a static target depth when nested layers inherit container depth', () => {
  const far = layer(0);
  const middle = layer(0);
  const near = layer(0);
  const groups = [0, 30, 60].map((depth, index) =>
    Object.assign(layer(depth).object, { list: [[far, middle, near][index]!.object] }),
  );
  [far, middle, near].forEach(({ object }, index) => (object.parentContainer = groups[index]));
  const hero = layer(90);
  const focus = createFocus(
    { phaser: { scene: scene(...groups, hero.object), hero: hero.object as never } },
    { ...DEFAULT_FOCUS, target: { x: 0, y: 180, z: 30 } },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  expect(middle.list.find((filter) => filter.x !== undefined)).toBeUndefined();
  expect(near.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('uses world coordinates for tilt-shift and inherited depth for haze', () => {
  const far = layer(0, 180);
  const hero = layer(0, 180);
  const near = layer(0, 180);
  Object.assign(far.object, { getWorldTransformMatrix: () => ({ ty: 0 }) });
  Object.assign(hero.object, { getWorldTransformMatrix: () => ({ ty: 180 }) });
  const groups = [0, 50, 100].map((depth, index) =>
    Object.assign(layer(depth).object, { list: [[far, hero, near][index]!.object] }),
  );
  [far, hero, near].forEach(({ object }, index) => (object.parentContainer = groups[index]));
  const focus = createFocus(
    { phaser: { scene: scene(...groups), hero: hero.object as never } },
    { ...DEFAULT_FOCUS, mode: 'tiltShift' },
    { haze: { color: '#ffffff', distance: 60 } },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  expect(far.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  expect(hero.object.filters).toBeNull();
  focus.dispose();
});

it('does not spend the minimal filter budget on hidden objects', () => {
  const hidden = Array.from({ length: 6 }, () => Object.assign(layer(0).object, { visible: false }));
  const far = layer(0);
  const hero = layer(100);
  const focus = createFocus(
    { phaser: { scene: scene(...hidden, far.object, hero.object), hero: hero.object as never } },
    { ...DEFAULT_FOCUS, quality: 'minimal' },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  focus.dispose();
});

it('ignores hidden depth extremes when rendering at high quality', () => {
  const far = layer(0);
  const hero = layer(50);
  const near = layer(100);
  const hidden = Object.assign(layer(1e9).object, { visible: false });
  const focus = createFocus(
    { phaser: { scene: scene(far.object, hero.object, near.object, hidden), hero: hero.object as never } },
    DEFAULT_FOCUS,
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  expect(near.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  focus.dispose();
});

it('does not spend the minimal filter budget on offscreen objects', () => {
  const offscreen = Array.from({ length: 6 }, (_, index) =>
    Object.assign(layer(51 + index).object, { getBounds: () => ({ x: 1000, y: 1000, width: 20, height: 20 }) }),
  );
  const far = layer(50);
  Object.assign(far.object, { getBounds: () => ({ x: 10, y: 10, width: 20, height: 20 }) });
  const hero = layer(0);
  const current = scene(...offscreen, far.object, hero.object);
  Object.assign(current.cameras.main, { worldView: { x: 0, y: 0, width: 100, height: 100 } });
  const focus = createFocus(
    { phaser: { scene: current, hero: hero.object as never } },
    { ...DEFAULT_FOCUS, quality: 'minimal' },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  focus.dispose();
});

it('keeps a parallax child when an ancestor changes its camera scroll factor', () => {
  const far = layer(0);
  Object.assign(far.object, { getBounds: () => ({ x: 10, y: 10, width: 20, height: 20 }) });
  const group = Object.assign(layer(0).object, { list: [far.object], scrollFactorX: 0, scrollFactorY: 1 });
  far.object.parentContainer = group;
  const hero = layer(100);
  const current = scene(group, hero.object);
  Object.assign(current.cameras.main, { worldView: { x: 1000, y: 0, width: 100, height: 100 } });
  const focus = createFocus(
    { phaser: { scene: current, hero: hero.object as never } },
    { ...DEFAULT_FOCUS, quality: 'minimal' },
  );
  focus.update(0);
  expect(far.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  focus.dispose();
});

it('prunes hidden ancestors and respects the camera render mask on minimal', () => {
  const hiddenChildren = Array.from({ length: 6 }, () => layer(0));
  const cameraCalls: unknown[] = [];
  const hidden = Object.assign(layer(0).object, {
    list: hiddenChildren.map(({ object }) => object),
    willRender(camera: unknown) {
      cameraCalls.push(camera);
      return false;
    },
  });
  hiddenChildren.forEach(({ object }) => (object.parentContainer = hidden));
  const far = layer(0);
  const hero = layer(100);
  const currentScene = scene(hidden, far.object, hero.object);
  const focus = createFocus(
    { phaser: { scene: currentScene, hero: hero.object as never } },
    { ...DEFAULT_FOCUS, quality: 'minimal' },
  );
  focus.update(0);
  expect(cameraCalls).toEqual([currentScene.cameras.main]);
  expect(hiddenChildren.every(({ list }) => list.length === 0)).toBe(true);
  expect(far.list.find((filter) => filter.x !== undefined)?.active).toBe(true);
  focus.dispose();
});

it('reserves minimal-tier filters for visible haze even when blur is disabled', () => {
  const background = layer(0);
  const hero = layer(0);
  const foreground = Array.from({ length: 6 }, () => layer(100));
  const focus = createFocus(
    {
      phaser: {
        scene: scene(background.object, hero.object, ...foreground.map(({ object }) => object)),
        hero: hero.object as never,
      },
    },
    { ...DEFAULT_FOCUS, strength: 0, quality: 'minimal' },
    { haze: { color: '#ffffff', distance: 10, density: 1 } },
  );
  focus.update(0);
  expect(background.list.find((filter) => filter.colorMatrix)?.active).toBe(true);
  focus.dispose();
});

describe('Phaser focus backend', () => {
  it('uses lower shader quality on low without dropping the depth blur', () => {
    const far = layer(0);
    const hero = layer(50);
    const low = createFocus(
      { phaser: { scene: scene(far.object, hero.object), hero: hero.object as never } },
      { ...DEFAULT_FOCUS, quality: 'low' },
    );
    low.update(0);
    const lowBlur = far.list.find((filter) => filter.x !== undefined)!;

    const highFar = layer(0);
    const highHero = layer(50);
    const high = createFocus(
      { phaser: { scene: scene(highFar.object, highHero.object), hero: highHero.object as never } },
      { ...DEFAULT_FOCUS, quality: 'high' },
    );
    high.update(0);
    const highBlur = highFar.list.find((filter) => filter.x !== undefined)!;

    expect(lowBlur.steps).toBe(1);
    expect(highBlur.steps).toBe(1);
    expect(lowBlur.quality).toBe(0);
    expect(highBlur.quality).toBe(1);
    low.dispose();
    high.dispose();
  });

  it('blurs far layers, never the hero, and bypasses and cleans up', () => {
    const far = layer(0);
    const hero = layer(50);
    const near = layer(60);
    const focus = createFocus(
      { phaser: { scene: scene(far.object, hero.object, near.object), hero: hero.object as never } },
      DEFAULT_FOCUS,
    );
    focus.update(0);
    expect(hero.object.filters).toBeNull();
    const blur = far.list.find((filter) => filter.x !== undefined)!;
    expect(blur.active).toBe(true);
    expect(blur.x).toBeGreaterThan(0);

    focus.setQuality('off');
    focus.update(16);
    expect(far.list.every((filter) => !filter.active)).toBe(true);

    focus.dispose();
    expect(far.list).toHaveLength(0);
  });

  it('keeps the container that holds the hero unfiltered', () => {
    const container = layer(50);
    const hero = layer(0);
    hero.object.parentContainer = container.object;
    const far = layer(0);
    const focus = createFocus(
      { phaser: { scene: scene(far.object, container.object), hero: hero.object as never } },
      DEFAULT_FOCUS,
    );
    focus.update(0);
    expect(container.object.filters).toBeNull();
    expect(far.list.length).toBeGreaterThan(0);
  });

  // Lighting draws its light field as images at depth 1e9; counted as layers they flattened every real band to 0 blur.
  it('ignores full-screen overlays when ranking layer depths', () => {
    const far = layer(0);
    const hero = layer(50);
    const near = layer(60);
    const overlay = layer(1e9);
    screenOverlays.add(overlay.object);
    const focus = createFocus(
      { phaser: { scene: scene(far.object, hero.object, near.object, overlay.object), hero: hero.object as never } },
      DEFAULT_FOCUS,
    );
    focus.update(0);
    expect(overlay.object.filters).toBeNull();
    expect(far.list.find((filter) => filter.x !== undefined)?.x).toBeGreaterThan(0);
  });
});
