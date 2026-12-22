import { describe, expect, it } from 'vitest';

import { createParticlePool } from './pool.js';
import { PARTICLE_PRESETS } from './presets.js';
import { PARTICLE_LIMITS } from './schema.js';

const FRAME = 1000 / 60;
const leaves = PARTICLE_PRESETS['forest-leaves']!;

describe('live emitter controls', () => {
  it('can enable an emitter created with an off effect without occupying a slot until enabled', () => {
    const pool = createParticlePool({ off: { ...leaves, quality: 'off' } });
    const emitter = pool.emit('off', { at: [0, 0, 0] });
    emitter.setEffect(leaves);
    for (let frame = 0; frame < 60; frame += 1) pool.step(FRAME);
    expect(pool.views.count).toBeGreaterThan(0);
  });

  it('leaves an off emitter unchanged when all slots are full', () => {
    const pool = createParticlePool({ off: { ...leaves, quality: 'off' }, leaves });
    const emitter = pool.emit('off', { at: [0, 0, 0] });
    const handles = Array.from({ length: PARTICLE_LIMITS.emitters }, () => pool.emit('leaves', { at: [0, 0, 0] }));
    expect(() => emitter.setEffect(leaves)).toThrow(RangeError);
    handles[0]!.dispose();
    expect(() => emitter.setEffect(leaves)).not.toThrow();
    for (let frame = 0; frame < 60; frame += 1) pool.step(FRAME);
    expect(pool.views.count).toBeGreaterThan(0);
  });

  it('uses the new effect seed for future particles', () => {
    const run = (seed: number) => {
      const pool = createParticlePool({ off: { ...leaves, quality: 'off' } });
      const emitter = pool.emit('off', { at: [0, 0, 0] });
      emitter.setEffect({ ...leaves, seed, rate: 60 });
      pool.step(FRAME);
      return pool.views.x[0];
    };
    expect(run(1)).toBe(run(1));
    expect(run(1)).not.toBe(run(999));
  });

  it('bounds live particles when the emitter area is edited repeatedly', () => {
    const effect = { ...leaves, count: 1, rate: 60, lifetime: [10, 10] as [number, number] };
    const pool = createParticlePool({ effect });
    const emitter = pool.emit('effect', { at: [0, 0, 0] });
    for (let frame = 0; frame < 60; frame += 1) {
      emitter.setEffect({ ...effect, emitter: { shape: 'box', size: [frame % 2, 0, 0] } });
      pool.step(FRAME);
    }
    expect(pool.views.count).toBeLessThanOrEqual(2);
  });

  it('starts a smaller replacement preset while the previous cloud is still alive', () => {
    const old = { ...leaves, count: 20, rate: 60, lifetime: [10, 10] as [number, number] };
    const pool = createParticlePool({ old });
    const emitter = pool.emit('old', { at: [0, 0, 0] });
    for (let frame = 0; frame < 40; frame += 1) pool.step(FRAME);
    expect(pool.views.count).toBe(20);
    emitter.setEffect({ ...old, count: 4, family: 'soft' });
    pool.step(FRAME);
    expect(Array.from(pool.views.family.subarray(0, pool.views.count))).toContain(1);
    expect(pool.views.count).toBeLessThanOrEqual(21);
  });
});

describe('live particle continuity', () => {
  it('keeps existing particles on their original gravity and wind response after a preset change', () => {
    const still = {
      ...leaves,
      emitter: { shape: 'point' as const },
      rate: 60,
      velocity: { x: [0, 0] as [number, number], y: [0, 0] as [number, number], z: [0, 0] as [number, number] },
      gravity: [0, 0, 0] as [number, number, number],
      windResponse: 0,
    };
    const wind = {
      sample(_x: number, _y: number, _z: number, _time: number, out: [number, number, number] = [0, 0, 0]) {
        out[0] = 1;
        return out;
      },
      set() {},
    };
    const pool = createParticlePool({ still }, wind);
    const emitter = pool.emit('still', { at: [0, 0, 0] });
    pool.step(FRAME);
    emitter.setPosition([5, 0, 0]);
    emitter.setEffect({ ...still, gravity: [0, 1, 0], windResponse: 1 });
    pool.step(FRAME);
    pool.step(FRAME);
    expect(pool.views.x[0]).toBe(0);
    expect(pool.views.y[0]).toBe(0);
    expect(pool.views.x[1]).toBeGreaterThan(5);
    expect(pool.views.y[1]).toBeGreaterThan(0);
  });

  it('moves and reconfigures an emitter without replacing its live particles', () => {
    const still = {
      ...leaves,
      emitter: { shape: 'point' as const },
      rate: 60,
      velocity: { x: [0, 0] as [number, number], y: [0, 0] as [number, number], z: [0, 0] as [number, number] },
      gravity: [0, 0, 0] as [number, number, number],
    };
    const pool = createParticlePool({ still });
    const emitter = pool.emit('still', { at: [0, 0, 0] });
    pool.step(FRAME);
    expect(pool.views.count).toBe(1);

    emitter.setPosition([5, 0, 0]);
    emitter.setEffect({ ...still, family: 'soft', count: 20 });
    pool.step(FRAME);

    expect(pool.views.count).toBe(2);
    expect(Array.from(pool.views.x.subarray(0, 2))).toEqual([0, 5]);
    expect(Array.from(pool.views.family.subarray(0, 2))).toEqual([0, 1]);
    expect(() => emitter.setPosition([NaN, 0, 0])).toThrow(RangeError);
  });
});
