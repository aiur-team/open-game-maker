import { describe, expect, it } from 'vitest';

import { createPixelPass } from './pixel-pass.js';

describe('pixel character pass', () => {
  it('quantizes opaque pixels to the palette and outlines the original silhouette', () => {
    const pixels = new Uint8ClampedArray(3 * 3 * 4);
    pixels.set([240, 20, 20, 255], 4 * 4);
    const pass = createPixelPass({ palette: ['#000000', '#ff0000'], outline: '#000000', shadingBands: 4 });
    pass(pixels, 3, 3);
    expect([...pixels.slice(16, 20)]).toEqual([255, 0, 0, 255]);
    for (const index of [1, 3, 5, 7]) expect([...pixels.slice(index * 4, index * 4 + 4)]).toEqual([0, 0, 0, 255]);
    for (const index of [0, 2, 6, 8]) expect(pixels[index * 4 + 3]).toBe(0);
  });

  it('rejects invalid palettes and bands instead of drawing undefined colors', () => {
    expect(() => createPixelPass({ palette: [] })).toThrow(/palette/i);
    expect(() => createPixelPass({ palette: ['bad'] })).toThrow(/color/i);
    expect(() => createPixelPass({ palette: ['#ffffff'], shadingBands: 1 })).toThrow(/bands/i);
  });

  it('uses shading bands before palette matching and hardens alpha', () => {
    const pixels = new Uint8ClampedArray([130, 130, 130, 255, 255, 255, 255, 40]);
    const pass = createPixelPass({ palette: ['#000000', '#aaaaaa', '#ffffff'], shadingBands: 3, outline: null });
    pass(pixels, 2, 1);
    expect([...pixels]).toEqual([170, 170, 170, 255, 0, 0, 0, 0]);
  });
});
