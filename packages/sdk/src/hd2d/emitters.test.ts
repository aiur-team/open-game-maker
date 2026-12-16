import { expect, it } from 'vitest';

import { createSceneEmitters } from './emitters.js';
import { createParticleDriver, type ParticleBackend } from './particles/create.js';
import type { ParticleEffect } from './particles/schema.js';
import type { Hd2dEmitter } from './scene.js';

it('applies an editor preset and area edit to the moving, visible runtime cloud', () => {
  const drawn: { family: number; x: number }[] = [];
  const backend: ParticleBackend = {
    begin: () => (drawn.length = 0),
    screen: (_x, _y, _z, out) => {
      out[2] = 10;
    },
    draw: (family, _slot, x) => drawn.push({ family, x }),
    end() {},
    dispose() {},
  };
  const effects: Record<string, ParticleEffect> = {};
  const driver = createParticleDriver(backend, { effects });
  const authored: Hd2dEmitter = { preset: 'forest-leaves', at: [0, 0, 0], density: 0 };
  const scene = createSceneEmitters(driver, effects, [authored]);
  const handle = scene.handles[0]!;
  handle.setPosition([20, 0, 0]);
  handle.configure({ density: 1 });
  for (let frame = 0; frame <= 120; frame += 1) driver.update((frame * 1000) / 60);
  expect(drawn.some((particle) => particle.family === 0 && particle.x > 10)).toBe(true);

  scene.apply([{ ...authored, preset: 'campfire-embers', area: [1, 1, 1] }]);
  for (let frame = 121; frame <= 150; frame += 1) driver.update((frame * 1000) / 60);
  expect(scene.handles[0]).toBe(handle);
  expect(drawn.some((particle) => particle.family === 0 && particle.x > 10)).toBe(true);
  expect(drawn.some((particle) => particle.family === 1 && particle.x > 19)).toBe(true);
  scene.apply([]);
  expect(Object.keys(effects)).toEqual([]);
  driver.dispose();
});

it('keeps a surviving emitter handle when another authored emitter is removed', () => {
  const backend: ParticleBackend = { begin() {}, screen() {}, draw() {}, end() {}, dispose() {} };
  const effects: Record<string, ParticleEffect> = {};
  const driver = createParticleDriver(backend, { effects });
  const first: Hd2dEmitter = { preset: 'forest-leaves', at: [0, 0, 0] };
  const second: Hd2dEmitter = { preset: 'forest-motes', at: [1, 0, 0] };
  const scene = createSceneEmitters(driver, effects, [first, second]);
  const removed = scene.handles[0]!;
  const survivor = scene.handles[1]!;
  survivor.setPosition([42, 0, 0]);
  scene.apply([second]);
  expect(scene.handles).toEqual([survivor]);
  removed.configure({ preset: 'campfire-embers' });
  expect(effects['0']!.seed).toBe(11);
  driver.dispose();
});

it('keeps a moving emitter when another emitter is inserted during an area edit', () => {
  const backend: ParticleBackend = { begin() {}, screen() {}, draw() {}, end() {}, dispose() {} };
  const effects: Record<string, ParticleEffect> = {};
  const driver = createParticleDriver(backend, { effects });
  const first: Hd2dEmitter = { preset: 'forest-leaves', at: [0, 0, 0] };
  const second: Hd2dEmitter = { preset: 'forest-motes', at: [10, 0, 0] };
  const scene = createSceneEmitters(driver, effects, [first, second]);
  const moving = scene.handles[0]!;
  const survivor = scene.handles[1]!;
  moving.setPosition([42, 0, 0]);
  scene.apply([{ preset: 'campfire-embers', at: [100, 0, 0] }, { ...first, area: [2, 3, 4] }, second]);
  expect(scene.handles[1]).toBe(moving);
  expect(scene.handles[2]).toBe(survivor);
  driver.dispose();
});

it('rejects capacity overflow before changing any handles and permits a clean retry', () => {
  const backend: ParticleBackend = { begin() {}, screen() {}, draw() {}, end() {}, dispose() {} };
  const effects: Record<string, ParticleEffect> = {};
  const driver = createParticleDriver(backend, { effects });
  const first: Hd2dEmitter = { preset: 'forest-leaves', at: [0, 0, 0] };
  const second: Hd2dEmitter = { preset: 'forest-motes', at: [1, 0, 0] };
  const scene = createSceneEmitters(driver, effects, [first, second]);
  const original = [...scene.handles];
  const extras = Array.from({ length: 5 }, () => driver.emit('0', { at: [0, 0, 0] }));
  const next = [first, second, { ...first, at: [2, 0, 0] }, { ...second, at: [3, 0, 0] }] as Hd2dEmitter[];
  expect(() => scene.apply(next)).toThrow(RangeError);
  expect(scene.handles).toEqual(original);
  expect(Object.keys(effects)).toEqual(['0', '1']);
  extras[0]!.dispose();
  scene.apply(next);
  expect(scene.handles).toHaveLength(4);
  expect(scene.handles.slice(0, 2)).toEqual(original);
  driver.dispose();
});
