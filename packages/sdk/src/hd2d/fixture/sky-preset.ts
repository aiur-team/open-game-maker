import type { LightingPreset } from '../lighting/index.js';

/** One wide shaft wash over a canopy dapple: the fixture's default look, which the lighting browser spec measures. */
export const FIXTURE_WASH: LightingPreset = {
  ambient: { color: '#a6b98b', intensity: 0.42 },
  grade: { temperature: 0.12, saturation: 0.9, contrast: 1.04 },
  shafts: { direction: 1.32, color: '#ffe7a1', intensity: 0.34 },
  dapple: { mask: 'canopy', scale: 0.25, speed: 0.08, intensity: 0.53 },
  lights: [],
};

/** The wash's light and grade with short beams and cloud shadows instead of the wash and dapple (`sky=1`). */
export const FIXTURE_SKY: LightingPreset = {
  ambient: FIXTURE_WASH.ambient,
  grade: FIXTURE_WASH.grade,
  shafts: {
    direction: 1.2,
    color: '#ffe7a1',
    intensity: 0.7,
    count: 4,
    reach: 0.5,
    width: 0.04,
    pool: 0.9,
    // The fixture is a forest; `weather=rain` in the URL clears the shafts.
    when: { biomes: ['forest'], weather: ['clear'] },
  },
  clouds: { coverage: 0.45, scale: 0.45, speed: 0.02, shadow: 0.6, sun: 0.3 },
};
