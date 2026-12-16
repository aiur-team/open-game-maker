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
