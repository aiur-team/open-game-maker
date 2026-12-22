import type { ParticlePool } from './pool.js';
import { PARTICLE_LIMITS } from './schema.js';

/** Keeps each particle's palette colour when the pool packs its live slots. */
export function createIdentity(initialPalette: readonly number[], seed: number) {
  const color = new Uint32Array(PARTICLE_LIMITS.visible);
  let previous = new Map<number, number>();
  let next = new Map<number, number>();
  let palette = initialPalette;
  let serial = seed >>> 0;
  return {
    color,
    setPalette(value: readonly number[]) {
      palette = value;
    },
    track(views: ParticlePool['views'], steps: number): void {
      if (steps === 0) return;
      next.clear();
      for (let index = 0; index < views.count; index += 1) {
        const id = views.id[index]!;
        let value = previous.get(id);
        if (value === undefined) {
          serial = (Math.imul(serial, 1664525) + 1013904223) >>> 0;
          value = palette[serial % palette.length]!;
        }
        color[index] = value;
        next.set(id, value);
      }
      [previous, next] = [next, previous];
    },
  };
}
