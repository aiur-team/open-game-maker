import { FIXED_STEP_MS, MAX_SPEED, type ParticlePool } from './pool.js';
import { PARTICLE_LIMITS } from './schema.js';

/**
 * Keeps each particle's palette colour on that particle. The core packs live particles with swap-remove, so a
 * slot can change owner between steps; a particle is matched to the previous slot it is within one step's motion of.
 */
export function createIdentity(initialPalette: readonly number[], seed: number) {
  const capacity = PARTICLE_LIMITS.visible;
  let x = new Float32Array(capacity);
  let y = new Float32Array(capacity);
  let z = new Float32Array(capacity);
  let color = new Uint32Array(capacity);
  let nx = new Float32Array(capacity);
  let ny = new Float32Array(capacity);
  let nz = new Float32Array(capacity);
  let ncolor = new Uint32Array(capacity);
  const matched = new Uint8Array(capacity);
  const pending = new Uint16Array(capacity);
  let count = 0;
  let palette = initialPalette;
  let serial = seed >>> 0;
  const near = (views: ParticlePool['views'], index: number, prev: number, tolerance: number) =>
    Math.abs(views.x[index]! - x[prev]!) <= tolerance &&
    Math.abs(views.y[index]! - y[prev]!) <= tolerance &&
    Math.abs(views.z[index]! - z[prev]!) <= tolerance;

  return {
    get color() {
      return color;
    },
    setPalette(next: readonly number[]) {
      palette = next;
    },
    track(views: ParticlePool['views'], steps: number): void {
      const tolerance = (MAX_SPEED * steps * FIXED_STEP_MS) / 1000 + 1e-4;
      matched.fill(0, 0, count);
      const next = views.count;
      let waiting = 0;
      for (let index = 0; index < next; index += 1) {
        if (index < count && near(views, index, index, tolerance)) {
          matched[index] = 1;
          ncolor[index] = color[index]!;
        } else pending[waiting++] = index;
      }
      for (let at = 0; at < waiting; at += 1) {
        const index = pending[at]!;
        let found = -1;
        for (let prev = 0; prev < count && found < 0; prev += 1)
          if (!matched[prev] && near(views, index, prev, tolerance)) found = prev;
        if (found >= 0) {
          matched[found] = 1;
          ncolor[index] = color[found]!;
        } else {
          // A new particle: a deterministic walk through the palette.
          serial = (Math.imul(serial, 1664525) + 1013904223) >>> 0;
          ncolor[index] = palette[serial % palette.length]!;
        }
      }
      for (let index = 0; index < next; index += 1) {
        nx[index] = views.x[index]!;
        ny[index] = views.y[index]!;
        nz[index] = views.z[index]!;
      }
      [x, nx] = [nx, x];
      [y, ny] = [ny, y];
      [z, nz] = [nz, z];
      [color, ncolor] = [ncolor, color];
      count = next;
    },
  };
}
