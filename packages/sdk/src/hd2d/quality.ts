export const HD2D_QUALITIES = ['off', 'minimal', 'low', 'high'] as const;
export type Hd2dQuality = (typeof HD2D_QUALITIES)[number];

export interface DeviceProfile {
  /** `window.devicePixelRatio`. */
  dpr: number;
  isMobile: boolean;
  /** Whether a WebGL context is available; without one every HD-2D effect is off. */
  webgl: boolean;
}

/** Above this pixel ratio a desktop drops to low: every effect buffer is paid per device pixel. */
const HIGH_DPR = 2;

/** The starting tier for a device: off without WebGL, low on phones and very dense screens, high otherwise. */
export function pickQuality({ dpr, isMobile, webgl }: DeviceProfile): Hd2dQuality {
  if (!webgl) return 'off';
  if (isMobile || dpr > HIGH_DPR) return 'low';
  return 'high';
}

export interface FrameBudget {
  /** A frame slower than this counts against the budget. */
  frameMs: number;
  /** Net slow frames (each fast frame forgives one) before the tier drops one step. */
  slowFrames: number;
}

/**
 * 30 fps with a little room, since the browser rounds the time of a frame, and about two seconds of net slow frames.
 * The 60-frame #1225 desktop Chromium probe measured Phaser at
 * 33 ms mean off, 33 ms mean / 34 ms p95 on low, and 36 ms mean / 42 ms p95 on high with one focus blur pass at
 * the tier's shader quality. High is near the effects-off baseline but slower than low; the runtime governor
 * handles slower devices and frame-time variation.
 */
export const DEFAULT_FRAME_BUDGET: FrameBudget = { frameMs: 35, slowFrames: 60 };

/** A gap this long is a pause (a hidden tab, a debugger, a stepped clock), not a slow frame; 1 fps still counts. */
const PAUSE_MS = 1000;

const STEP_DOWN: Record<Hd2dQuality, Hd2dQuality> = { high: 'low', low: 'minimal', minimal: 'minimal', off: 'off' };

/** Counts slow frames and answers the tier to run next: one step lower once the budget is spent, never higher. */
export function createFrameGovernor(budget: FrameBudget = DEFAULT_FRAME_BUDGET) {
  let slow = 0;
  return {
    sample(frameMs: number, quality: Hd2dQuality): Hd2dQuality {
      if (!(frameMs > 0) || frameMs > PAUSE_MS) return quality;
      slow = frameMs > budget.frameMs ? slow + 1 : Math.max(0, slow - 1);
      if (slow < budget.slowFrames) return quality;
      slow = 0;
      return STEP_DOWN[quality];
    },
    reset(): void {
      slow = 0;
    },
  };
}

/** Anything with a quality tier: an `Hd2d`, a `Vfx`, or the game's own effects. */
export interface QualityTarget {
  setQuality(quality: Hd2dQuality): void;
}

export interface QualityController {
  readonly quality: Hd2dQuality;
  /** Puts a target on the controller's tier now and on every change; returns the call that removes it. */
  add(target: QualityTarget): () => void;
  /** One frame's duration; slow frames step every target down together. */
  sample(frameMs: number): void;
  /** Pins a tier (a settings menu, a capture) and restarts the slow-frame count. */
  setQuality(quality: Hd2dQuality): void;
}

/**
 * One quality tier for the whole game. Create HD-2D and VFX with `budget: false`, `add` them here and call `sample`
 * once per frame, so one slow-frame count drives every effect system instead of each stepping down on its own.
 */
export function createQualityController(
  options: { quality?: Hd2dQuality; budget?: FrameBudget } = {},
): QualityController {
  const governor = createFrameGovernor(options.budget ?? DEFAULT_FRAME_BUDGET);
  const targets = new Set<QualityTarget>();
  let quality: Hd2dQuality = options.quality ?? 'high';
  const apply = (next: Hd2dQuality) => {
    if (next === quality) return;
    quality = next;
    for (const target of targets) target.setQuality(next);
  };
  return {
    get quality() {
      return quality;
    },
    add(target) {
      targets.add(target);
      target.setQuality(quality);
      return () => targets.delete(target);
    },
    sample(frameMs) {
      apply(governor.sample(frameMs, quality));
    },
    setQuality(next) {
      governor.reset();
      apply(next);
    },
  };
}
