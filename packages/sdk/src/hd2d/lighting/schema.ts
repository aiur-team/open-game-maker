import { z } from 'zod';
import { HD2D_QUALITIES } from '../quality.js';

const ColorSchema = z.string().regex(/^#[\da-fA-F]{6}$/);

export const LightingQualitySchema = z.enum(HD2D_QUALITIES);
export type LightingQuality = z.infer<typeof LightingQualitySchema>;

export const LightingPresetSchema = z.object({
  ambient: z.object({ color: ColorSchema, intensity: z.number().min(0).max(1) }),
  grade: z
    .object({
      temperature: z.number().min(-1).max(1),
      saturation: z.number().min(0).max(2),
      contrast: z.number().min(0).max(2),
    })
    .optional(),
  shafts: z
    .object({
      direction: z.number(),
      color: ColorSchema,
      intensity: z.number().min(0).max(1),
      mask: z.string().optional(),
      /** Set to draw this many short beams instead of one wide wash. */
      count: z.number().int().min(1).max(12).optional(),
      /** How far down the view the beams reach, as a share of its height (default 0.45). */
      reach: z.number().min(0.05).max(1).optional(),
      /** Beam width in view heights (default 0.035). */
      width: z.number().positive().max(0.5).optional(),
      /** Brightness of the lit patch each beam leaves on the ground (default 0.8). */
      pool: z.number().min(0).max(1).optional(),
      /**
       * Set to make beams come and go: each of the `count` slots shows a beam for about this many seconds at a random
       * place, length and brightness, then fades and returns elsewhere. Only some reach the ground and light a patch.
       */
      cycle: z.number().positive().optional(),
      /** Share of cycles in which a slot shows a beam at all (default 1). */
      chance: z.number().min(0).max(1).optional(),
      /** Shafts only appear in these biomes and weathers (see `Lighting.setConditions`); unset means always. */
      when: z
        .object({
          biomes: z.array(z.string().min(1)).optional(),
          weather: z.array(z.string().min(1)).optional(),
        })
        .optional(),
    })
    .optional(),
  /** Drifting cloud shadows over the ground, with sunny patches between them. */
  clouds: z
    .object({
      coverage: z.number().min(0).max(1),
      /** Cloud size in view heights. */
      scale: z.number().positive(),
      /** Drift in view heights per second. */
      speed: z.number().min(0),
      /** Drift direction in radians (default 0.3). */
      direction: z.number().optional(),
      /** How dark the ground is under a cloud. */
      shadow: z.number().min(0).max(1),
      /** How much light the sunny patches add. */
      sun: z.number().min(0).max(1),
    })
    .optional(),
  dapple: z
    .object({
      mask: z.string(),
      scale: z.number().positive(),
      speed: z.number().min(0),
      intensity: z.number().min(0).max(1),
    })
    .optional(),
  lights: z
    .array(
      z.object({
        id: z.string().min(1),
        x: z.number(),
        y: z.number(),
        radius: z.number().positive(),
        color: ColorSchema,
        intensity: z.number().min(0).max(1),
        falloff: z.number().min(0).optional(),
        flicker: z
          .object({
            amount: z.number().min(0).max(1),
            rate: z.number().positive(),
            seed: z.number().int(),
          })
          .optional(),
      }),
    )
    .optional(),
});

export type LightingPreset = z.infer<typeof LightingPresetSchema>;

/**
 * Daylight forest edge, after the creator's HD-2D rounds 3-4 (#1149, #1211): a few short beams in the top half that
 * come and go and light a patch of ground, with cloud shadows and sunny spots between them. Values are Dusk Helm's
 * tuned field scene with the reach lowered to his top-half rule (gm-hd2d lighting-design, starting recipes).
 */
export const DEFAULT_FOREST_LIGHTING: LightingPreset = {
  ambient: { color: '#e8f0ff', intensity: 0.85 },
  grade: { temperature: -0.1, saturation: 1, contrast: 1.1 },
  shafts: {
    direction: 1.2,
    color: '#fff0c2',
    intensity: 0.15,
    count: 3,
    reach: 0.5,
    width: 0.05,
    pool: 0.5,
    cycle: 6,
    chance: 0.5,
  },
  clouds: { coverage: 0.42, scale: 0.55, speed: 0.06, direction: 0.4, shadow: 0.38, sun: 0.4 },
  lights: [],
};

export function maxLightsFor(quality: LightingQuality): number {
  switch (quality) {
    case 'off':
      return 0;
    case 'minimal':
      return 2;
    case 'low':
      return 4;
    case 'high':
      return 8;
  }
}
