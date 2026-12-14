import { describe, expect, it } from 'vitest';
import { DEFAULT_FOREST_LIGHTING, LightingPresetSchema, LightingQualitySchema, maxLightsFor } from './schema.js';

describe('lighting preset', () => {
  it('accepts the spike-shaped forest preset', () => {
    expect(LightingPresetSchema.safeParse(DEFAULT_FOREST_LIGHTING).success).toBe(true);
  });

  // The creator's HD-2D rounds 3-4 (#1149, #1211): several short beams that come and go in the top half and light a
  // patch of ground, plus cloud shadows; never one wide wash. New scenes start from this default (#1805).
  it("starts from the creator's short, rare, top-half beams with cloud shadows, not one wide wash", () => {
    const { shafts, clouds, dapple } = DEFAULT_FOREST_LIGHTING;
    expect(shafts?.count).toBeGreaterThan(1);
    expect(shafts?.reach).toBeLessThanOrEqual(0.5);
    expect(shafts?.cycle).toBeGreaterThan(0);
    expect(shafts?.chance).toBeLessThan(1);
    expect(shafts?.pool).toBeGreaterThan(0);
    expect(clouds?.coverage).toBeGreaterThan(0);
    expect(dapple).toBeUndefined();
  });

  it('rejects negative light radius and unknown quality', () => {
    const invalidPreset = {
      ...DEFAULT_FOREST_LIGHTING,
      lights: [{ id: 'lantern', x: 2, y: 3, radius: -1, color: '#ffcc88', intensity: 0.8 }],
    };
    expect(LightingPresetSchema.safeParse(invalidPreset).success).toBe(false);
    expect(LightingQualitySchema.safeParse('medium').success).toBe(false);
  });

  it('rejects values outside the preset ranges', () => {
    expect(
      LightingPresetSchema.safeParse({
        ...DEFAULT_FOREST_LIGHTING,
        ambient: { color: '#ffffff', intensity: 1.1 },
      }).success,
    ).toBe(false);
  });

  it('caps light counts by quality', () => {
    expect(maxLightsFor('off')).toBe(0);
    expect(maxLightsFor('low')).toBe(4);
    expect(maxLightsFor('high')).toBe(8);
  });
});
