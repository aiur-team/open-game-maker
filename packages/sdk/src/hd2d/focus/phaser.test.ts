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
