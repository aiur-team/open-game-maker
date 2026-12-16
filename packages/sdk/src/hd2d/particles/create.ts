import type { Camera, Object3D, WebGLRenderer } from 'three';
import type Phaser from 'phaser';

import { blurForDepth, type FocusConfig } from '../focus/index.js';
import { sampleShaftIntensity, type LightingPreset } from '../lighting/index.js';
import type { Hd2dQuality } from '../quality.js';
import { createParticlePool, FIXED_STEP_MS, type EmitOptions, type ParticleHandle, type ParticlePool } from './pool.js';
import { PARTICLE_PRESETS } from './presets.js';
import { createIdentity } from './identity.js';
import { LEAF_SIZE } from './textures.js';
import { PARTICLE_LIMITS, particleEffectSchema, type ParticleEffect } from './schema.js';
import { createWindField, type WindField, type WindSettings } from './wind.js';
import { createPhaserParticles } from './phaser.js';
import { createThreeParticles } from './three.js';

export type ParticleQuality = Hd2dQuality;

/**
 * Where particles draw. Pool units are y-up; Phaser maps them to screen pixels (`scale` pixels per unit, y flipped),
 * three.js draws them in `parent`'s space (the scene by default), so a scaled group sets the units.
 */
export type ParticlesTarget =
  | { phaser: { scene: Phaser.Scene; scale?: number } }
  | { three: { renderer: WebGLRenderer; scene: Object3D; camera: Camera; parent?: Object3D } };

export interface ParticlesOptions {
  wind?: WindSettings;
  effects?: Readonly<Record<string, ParticleEffect>>;
  quality?: ParticleQuality;
  seed?: number;
  /** Soft motes take their light from this preset's shafts. */
  lighting?: LightingPreset;
  /** Soft motes away from `depth` (0 far .. 1 near) grow and fade by the focus core's blur. */
  focus?: { config: FocusConfig; depth: number };
}

export interface Particles {
  emit(name: string, options: EmitOptions): ParticleHandle;
  /** Emitters currently occupying the shared driver limit, including those fading out. */
  readonly emitterCount: number;
  setWind(wind: Partial<WindSettings>): void;
  setQuality(quality: ParticleQuality): void;
  update(timeMs: number): void;
  dispose(): void;
  /** Particles drawn by the last update. */
  readonly drawn: number;
}

/** 0 = pixel leaf, 1 = soft mote (the pool's `family` values). */
export type Family = 0 | 1;

/** What a renderer backend implements; the driver owns simulation, colour, light and focus. */
export interface ParticleBackend {
  /** Called once per frame before any `screen` or `draw`. */
  begin(): void;
  /**
   * Writes the pool position's screen position (0..1, y down) and pixels per pool unit into `out`, and may write the
   * view's width / height into `out[3]` so motes take their light from the same short beams the lighting draws.
   */
  screen(x: number, y: number, z: number, out: Float64Array): void;
  draw(
    family: Family,
    slot: number,
    x: number,
    y: number,
    z: number,
    rot: number,
    size: number,
    alpha: number,
    color: number,
  ): void;
  /** Hides every slot at or past the drawn counts. */
  end(pixel: number, soft: number): void;
  dispose(): void;
}

export const DEFAULT_WIND: WindSettings = { direction: [1, -0.15, 0.2], strength: 0.35, seed: 1 };
/** Alpha a mote keeps outside every shaft: it reads as floating dust only where light catches it. */
export const MOTE_SHADE = 0.3;
/**
 * Extra rate scale at the low tier, on top of the core halving rate and cap: low lands near 40% of high, so its
 * sampling noise stays under the half-of-high budget.
 */
const LOW_DENSITY = 0.8;
/** Leaves flip in quarter turns so their pixels stay on the grid. */
const LEAF_TURN = Math.PI / 2;

/**
 * A soft mote's look: alpha follows the shaft light at its screen position, and out of focus it grows by the blur
 * radius on each side and fades in step, so it reads as a soft disc rather than vanishing. Writes [size, alpha].
 */
export function moteLook(
  options: Pick<ParticlesOptions, 'lighting' | 'focus'>,
  screenX: number,
  screenY: number,
  timeMs: number,
  sizePx: number,
  alpha: number,
  out: Float64Array,
  aspect?: number,
): void {
  const light = options.lighting ? sampleShaftIntensity(options.lighting, screenX, screenY, timeMs, aspect) : 1;
  // HD-2D convention: lower on screen is nearer, like the Phaser depth the focus core reads.
  const blur = options.focus ? blurForDepth(options.focus.config, screenY, options.focus.depth) : 0;
  const grown = sizePx + 2 * blur;
  const spread = sizePx > 0 ? sizePx / grown : 1;
  out[0] = grown;
  out[1] = alpha * (MOTE_SHADE + (1 - MOTE_SHADE) * light) * spread;
}

function effectiveQuality(effect: ParticleEffect['quality'], scene: ParticleQuality): ParticleEffect['quality'] {
  if (effect === 'off' || scene === 'off') return 'off';
  return effect === 'low' || scene === 'low' || scene === 'minimal' ? 'low' : 'high';
}

function hexColor(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

interface Emission {
  name: string;
  effect: ParticleEffect;
  at: EmitOptions['at'];
  intensity: number;
  ordinal: number;
  pool: ParticlePool;
  inner: ParticleHandle;
  identity: ReturnType<typeof createIdentity>;
  stopped: boolean;
}

function tieredEffect(effect: ParticleEffect, quality: ParticleQuality, seed: number, ordinal: number): ParticleEffect {
  const tier = effectiveQuality(effect.quality, quality);
  const density = quality === 'minimal' ? LOW_DENSITY / 2 : tier === 'low' ? LOW_DENSITY : 1;
  const mixedSeed = effect.seed + seed * 7919 + ordinal * 104729;
  if (!Number.isFinite(mixedSeed)) throw new RangeError('rng seed must be finite');
  return { ...effect, seed: mixedSeed >>> 0, rate: effect.rate * density, quality: tier };
}

function emissionHandle(
  emission: Emission,
  emissions: Emission[],
  quality: () => ParticleQuality,
  seed: number,
): ParticleHandle {
  return {
    stop() {
      emission.stopped = true;
      emission.inner.stop();
    },
    setIntensity(value) {
      emission.inner.setIntensity(value);
      emission.intensity = value;
    },
    setPosition(at) {
      emission.inner.setPosition(at);
      emission.at = [...at];
    },
    setEffect(next) {
      const effect = particleEffectSchema.parse(next);
      emission.inner.setEffect(tieredEffect(effect, quality(), seed, emission.ordinal));
      emission.effect = effect;
      emission.identity.setPalette((effect.palette ?? ['#ffffff']).map(hexColor));
    },
    dispose() {
      const index = emissions.indexOf(emission);
      if (index >= 0) emissions.splice(index, 1);
    },
  };
}

/** Drives the core particle pool and draws it with a Phaser 4 or three.js backend; the target's key picks it. */
export function createParticles(target: ParticlesTarget, options: ParticlesOptions = {}): Particles {
  const backend =
    'phaser' in target
      ? createPhaserParticles(target.phaser)
      : 'three' in target
        ? createThreeParticles(target.three)
        : undefined;
  if (!backend) throw new Error('createParticles needs a { phaser } or { three } target');
  return createParticleDriver(backend, options);
}

export function createParticleDriver(backend: ParticleBackend, options: ParticlesOptions = {}): Particles {
  const effects = options.effects ?? PARTICLE_PRESETS;
  const seed = options.seed ?? 1;
  const wind: WindField = createWindField(options.wind ?? DEFAULT_WIND);
  let quality: ParticleQuality = options.quality ?? 'high';
  const emissions: Emission[] = [];
  let ordinals = 0;
  let lastTime: number | undefined;
  let drawn = 0;
  const point = new Float64Array(4);
  const look = new Float64Array(2);

  /** One pool per emit, prewarmed through a full lifetime so ambient effects start already in the air. */
  function start(emission: Omit<Emission, 'pool' | 'inner' | 'identity'>): Emission {
    const effect = tieredEffect(emission.effect, quality, seed, emission.ordinal);
    const pool = createParticlePool({ [emission.name]: effect }, wind);
    const inner = pool.emit(emission.name, { at: emission.at, intensity: emission.intensity });
    const palette = (emission.effect.palette ?? ['#ffffff']).map(hexColor);
    const identity = createIdentity(palette, effect.seed);
    if (effect.quality !== 'off')
      for (let ms = 0; ms < emission.effect.lifetime[1] * 1000; ms += FIXED_STEP_MS)
        identity.track(pool.views, pool.step(FIXED_STEP_MS));
    return { ...emission, pool, inner, identity };
  }

  return {
    get drawn() {
      return drawn;
    },
    get emitterCount() {
      return emissions.length;
    },
    emit(name, emitOptions) {
      const effect = effects[name];
      if (!effect) throw new RangeError(`unknown particle effect: ${name}`);
      if (emissions.length >= PARTICLE_LIMITS.emitters)
        throw new RangeError(`particle emitter limit is ${PARTICLE_LIMITS.emitters}`);
      const emission = start({
        name,
        effect,
        at: [...emitOptions.at],
        intensity: emitOptions.intensity ?? 1,
        ordinal: ordinals++,
        stopped: false,
      });
      emissions.push(emission);
      return emissionHandle(emission, emissions, () => quality, seed);
    },
    setWind(next) {
      wind.set(next);
    },
    setQuality(next) {
      if (next === quality) return;
      quality = next;
      // Tiers change rate and cap inside the pool, so live emitters restart (prewarmed) at the new tier.
      for (let index = 0; index < emissions.length; index += 1) {
        const old = emissions[index]!;
        if (old.stopped) emissions.splice(index--, 1);
        else Object.assign(old, start(old));
      }
    },
    update(timeMs) {
      const dt = lastTime === undefined ? 0 : Math.max(0, timeMs - lastTime);
      lastTime = timeMs;
      backend.begin();
      let pixel = 0;
      let soft = 0;
      for (let at = 0; at < emissions.length; at += 1) {
        const emission = emissions[at]!;
        const steps = emission.pool.step(dt);
        if (steps > 0) emission.identity.track(emission.pool.views, steps);
        const { x, y, z, rot, size, alpha, family, count } = emission.pool.views;
        // A stopped emitter frees its slot once its last particle is gone.
        if (emission.stopped && count === 0) {
          emissions.splice(at--, 1);
          continue;
        }
        const colors = emission.identity.color;
        for (let index = 0; index < count; index += 1) {
          if (pixel + soft >= PARTICLE_LIMITS.visible) break;
          const isSoft = family[index] === 1;
          if (isSoft && soft >= PARTICLE_LIMITS.soft) continue;
          // The core fades alpha over the whole life; hold it opaque, fading in over the first sixth and out over the last quarter.
          const life = Math.min(1, alpha[index]! * 4, (1 - alpha[index]!) * 6);
          backend.screen(x[index]!, y[index]!, z[index]!, point);
          if (isSoft) {
            moteLook(
              options,
              point[0]!,
              point[1]!,
              timeMs,
              size[index]! * point[2]!,
              life,
              look,
              point[3]! || undefined,
            );
            backend.draw(1, soft++, x[index]!, y[index]!, z[index]!, 0, look[0]! / point[2]!, look[1]!, colors[index]!);
          } else {
            const turn = Math.round(rot[index]! / LEAF_TURN) * LEAF_TURN;
            // Whole texels on screen, so the nearest-sampled leaf keeps every pixel.
            const texels = Math.max(1, Math.round((size[index]! * point[2]!) / LEAF_SIZE)) * LEAF_SIZE;
            backend.draw(0, pixel++, x[index]!, y[index]!, z[index]!, turn, texels / point[2]!, life, colors[index]!);
          }
        }
      }
      backend.end(pixel, soft);
      drawn = pixel + soft;
    },
    dispose() {
      emissions.length = 0;
      backend.dispose();
    },
  };
}
