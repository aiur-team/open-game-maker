/** Isometric grid of 128x64 ground diamonds. Every module here draws and measures on it. */
export const TILE_WIDTH = 128;
export const TILE_HEIGHT = 64;
/** Pixel row of a piece's image that sits on its cell's centre (the middle of the ground diamond). */
export const IMAGE_ANCHOR_Y = 208;

/** Piece layers, back to front. */
export const LAYERS = ['floor', 'wall', 'decor', 'roof'] as const;
export type Layer = (typeof LAYERS)[number];
/** Draw order of pieces that share a cell. */
export const LAYER_DEPTH: Record<Layer, number> = { floor: 0, wall: 0.1, decor: 0.2, roof: 0.3 };

/** The four sides a piece is drawn from, in quarter turns. */
export const TILE_FACINGS = ['E', 'N', 'W', 'S'] as const;
export type TileFacing = (typeof TILE_FACINGS)[number];
/** Tiled `rotation` of each facing. */
export const ROTATION: Record<TileFacing, number> = { E: 0, N: 90, W: 180, S: 270 };

/** Layer of each piece category; every other category is decor. */
export const CATEGORY_LAYERS: Record<string, Layer> = { Ground: 'floor', Wall: 'wall', Door: 'wall', Roof: 'roof' };

export function layerForCategory(category: string): Layer {
  return CATEGORY_LAYERS[category] ?? 'decor';
}

export interface IsoPoint {
  x: number;
  y: number;
}

/** Top point of an isometric tile in an origin-free 128x64 diamond projection. */
export function isoToWorld(x: number, y: number): IsoPoint {
  return { x: (x - y) * (TILE_WIDTH / 2), y: (x + y) * (TILE_HEIGHT / 2) };
}

/** Exact inverse of {@link isoToWorld}; fractional coordinates are preserved for grid-edge placement. */
export function worldToIso(x: number, y: number): IsoPoint {
  return { x: x / TILE_WIDTH + y / TILE_HEIGHT, y: y / TILE_HEIGHT - x / TILE_WIDTH };
}
