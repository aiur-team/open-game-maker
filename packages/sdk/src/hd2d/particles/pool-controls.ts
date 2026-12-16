import { SeededRng } from '../../core/rng.js';
import { PARTICLE_LIMITS, particleEffectSchema, type ParticleEffect } from './schema.js';
import type { EmitOptions, ParticleHandle } from './pool.js';

export interface Emitter {
  effect: ParticleEffect;
  rng: SeededRng;
  at: [number, number, number];
  intensity: number;
  accumulator: number;
  active: boolean;
  live: number;
  generation: number;
  current: number;
  cap: number;
  /** Wind at the emitter, sampled once per substep (noise calls allocate, so not per particle). */
  gust: [number, number, number];
}

export function checkIntensity(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('emitter intensity must be non-negative');
  return value;
}

export function position(at: EmitOptions['at']): [number, number, number] {
  if (at.length !== 3 || !at.every(Number.isFinite)) throw new RangeError('emitter position must be finite');
  return [at[0], at[1], at[2]];
}

const capFor = (effect: ParticleEffect) => (effect.quality === 'low' ? Math.floor(effect.count / 2) : effect.count);

export function prepareSlot(emitter: Emitter, slots: (Emitter | null)[], slot: number, next: ParticleEffect): number {
  if (!emitter.active) return slot;
  if (next.quality === 'off' && emitter.live === 0 && slots[slot] === emitter) slots[slot] = null;
  else if (next.quality !== 'off' && slots[slot] !== emitter) {
    slot = slots.indexOf(null);
    if (slot < 0) throw new RangeError(`particle emitter limit is ${PARTICLE_LIMITS.emitters}`);
    slots[slot] = emitter;
  }
  return slot;
}

export function newEmitter(
  effect: ParticleEffect,
  at: [number, number, number],
  intensity: number,
  ordinal: number,
): Emitter {
  return {
    effect,
    rng: new SeededRng(effect.seed + ordinal * 0x9e3779b9),
    at,
    intensity,
    accumulator: 0,
    active: true,
    live: 0,
    generation: 0,
    current: 0,
    cap: capFor(effect),
    gust: [0, 0, 0],
  };
}

export function emitterHandle(
  emitter: Emitter,
  stop: () => void,
  dispose: () => void,
  prepareEffect: (effect: ParticleEffect) => void,
): ParticleHandle {
  return {
    stop,
    setIntensity(value) {
      emitter.intensity = checkIntensity(value);
    },
    setPosition(value) {
      emitter.at = position(value);
    },
    setEffect(value) {
      const effect = particleEffectSchema.parse(value);
      prepareEffect(effect);
      emitter.effect = effect;
      emitter.cap = capFor(effect);
      emitter.generation = (emitter.generation + 1) >>> 0;
      emitter.current = 0;
    },
    dispose,
  };
}
