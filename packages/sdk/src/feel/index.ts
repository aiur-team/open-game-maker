import type { HostApi, PlayerSettings } from '@ogm/contracts/game';

/**
 * Game feel shared by every engine: a hit-stop bus, a trauma camera shake, the player's motion and flash settings as
 * scales, and haptic tiers. Deterministic (no wall clock, no Math.random), so probe traces and replays agree.
 */

export type FeelScale = {
  /** Camera shake multiplier: 0 with reduce motion, else the player's shake strength. */
  shake: number;
  /** Screen flash multiplier: 0 with reduce flashing. */
  flash: number;
  /** Status-effect and particle intensity multiplier, halved with reduce motion. */
  effects: number;
  haptics: boolean;
};

const unit = (value: number | undefined, fallback = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;

/** The player's settings as multipliers; a setting the host does not send yet counts as full strength. */
export function feelScale(settings: Partial<PlayerSettings> = {}): FeelScale {
  const reduceMotion = settings.reduceMotion === true;
  return {
    shake: reduceMotion ? 0 : unit(settings.shakeStrength),
    flash: settings.reduceFlash === true ? 0 : 1,
    effects: unit(settings.effectIntensity) * (reduceMotion ? 0.5 : 1),
    haptics: settings.haptics !== false && !reduceMotion,
  };
}

/**
 * The hit-stop bus: any system asks for a freeze in fixed ticks; the longest request wins. Call `step()` once per
 * fixed tick before simulating; while it returns true, skip the simulation (keep drawing).
 */
export class HitStop {
  private left = 0;
  private readonly listeners = new Set<(frames: number) => void>();

  /** Freeze the next `frames` ticks (or longer, if a longer stop is running). */
  request(frames: number): void {
    const ticks = Math.max(0, Math.floor(frames));
    if (ticks === 0) return;
    this.left = Math.max(this.left, ticks);
    for (const listener of this.listeners) listener(ticks);
  }

  /** True when this tick is frozen. */
  step(): boolean {
    if (this.left === 0) return false;
    this.left -= 1;
    return true;
  }

  get remaining(): number {
    return this.left;
  }

  /** Hear every request (for a flash, a sound or a haptic on the same hit). */
  on(listener: (frames: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export type ShakeOffset = { x: number; y: number; angle: number };

/** Smooth deterministic noise in -1..1 for channel `channel` at time `t`. */
function noise(seed: number, channel: number, t: number): number {
  const hash = (n: number) => {
    let h = Math.imul(n ^ Math.imul(seed, 0x9e3779b1) ^ Math.imul(channel, 0x85ebca6b), 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x27d4eb2f);
    return ((h ^ (h >>> 13)) >>> 0) / 0xffffffff;
  };
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  return (hash(i) * (1 - s) + hash(i + 1) * s) * 2 - 1;
}

/**
 * Trauma camera shake: hits add trauma (0..1), it decays over time, and the offset grows with trauma squared, so
 * small hits barely move the camera and big ones kick. Scaled by the player's shake setting.
 */
export class TraumaCamera {
  private trauma = 0;
  private time = 0;
  scale = 1;

  constructor(
    private readonly options: {
      /** Largest offset, in the caller's units (pixels or metres). */
      maxOffset?: number;
      /** Largest roll, radians. */
      maxAngle?: number;
      /** Trauma lost per second. */
      decay?: number;
      /** Noise samples per second. */
      frequency?: number;
      seed?: number;
    } = {},
  ) {}

  add(amount: number): void {
    this.trauma = Math.min(1, Math.max(0, this.trauma + amount));
  }

  step(dtSeconds: number): void {
    this.time += dtSeconds;
    this.trauma = Math.max(0, this.trauma - (this.options.decay ?? 1.5) * dtSeconds);
  }

  get level(): number {
    return this.trauma;
  }

  offset(): ShakeOffset {
    const amount = this.trauma * this.trauma * this.scale;
    if (amount === 0) return { x: 0, y: 0, angle: 0 };
    const t = this.time * (this.options.frequency ?? 25);
    const seed = this.options.seed ?? 1;
    return {
      x: (this.options.maxOffset ?? 8) * amount * noise(seed, 0, t),
      y: (this.options.maxOffset ?? 8) * amount * noise(seed, 1, t),
      angle: (this.options.maxAngle ?? 0.05) * amount * noise(seed, 2, t),
    };
  }
}

export type HapticTier = 'tap' | 'hit' | 'heavy' | 'impact';
const TIERS: Record<HapticTier, 'light' | 'medium' | 'heavy' | number[]> = {
  tap: 'light',
  hit: 'medium',
  heavy: 'heavy',
  impact: [40, 30, 60],
};

export type Feel = {
  hitStop: HitStop;
  camera: TraumaCamera;
  /** The current settings scales; they follow the host's settings. */
  scale(): FeelScale;
  /** A haptic pulse of this tier, when the player allows haptics. */
  haptic(tier: HapticTier): void;
  /** Hit-stop ticks left and camera trauma, for the game's `probes()` (gm run --probe-trace reads them). */
  probes(): { hitStop: number; trauma: number };
  dispose(): void;
};

/** One feel kit for a game, following the host's settings when a host is given. */
export function createFeel(
  host?: Pick<HostApi, 'settings' | 'haptics'>,
  options: ConstructorParameters<typeof TraumaCamera>[0] = {},
): Feel {
  const hitStop = new HitStop();
  const camera = new TraumaCamera(options);
  let current = feelScale();
  const apply = (settings: Partial<PlayerSettings>) => {
    current = feelScale(settings);
    camera.scale = current.shake;
  };
  const off = host?.settings.onChange(apply);
  return {
    hitStop,
    camera,
    scale: () => current,
    haptic(tier) {
      if (current.haptics) host?.haptics.pulse(TIERS[tier]);
    },
    probes: () => ({ hitStop: hitStop.remaining, trauma: Math.round(camera.level * 1000) / 1000 }),
    dispose: () => off?.(),
  };
}
