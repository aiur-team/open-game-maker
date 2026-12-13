import type { Box3 } from 'three';

/** Match the map's 64 by 32 isometric axes for one world unit. */
const PIXELS_PER_UNIT = 64 * Math.SQRT2;
export const ELEVATION_PIXELS_PER_UNIT = 64 * Math.sqrt(3 / 2);
const MAX_IMAGE = 512;
const PADDING = 4;

export type ModelFrame = {
  width: number;
  height: number;
  scale: number;
  anchorX: number;
  anchorY: number;
  viewWidth: number;
  viewHeight: number;
};

/** Bounds in a shared orthographic projection, including the asset's world origin as its placement anchor. */
export function modelFrame(bounds: Box3): ModelFrame {
  const values = [bounds.min.x, bounds.min.y, bounds.min.z, bounds.max.x, bounds.max.y, bounds.max.z];
  if (values.some((value) => !Number.isFinite(value))) throw new Error('invalid model bounds');
  const right = (x: number, z: number) => (x - z) / Math.SQRT2;
  const up = (x: number, y: number, z: number) => -(x + z) / (2 * Math.SQRT2) + (Math.sqrt(3) * y) / 2;
  const points = [bounds.min.x, bounds.max.x].flatMap((x) =>
    [bounds.min.y, bounds.max.y].flatMap((y) =>
      [bounds.min.z, bounds.max.z].map((z) => ({ x: right(x, z), y: up(x, y, z) })),
    ),
  );
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  const fullWidth = Math.max(1, (maxX - minX) * PIXELS_PER_UNIT + 2 * PADDING);
  const fullHeight = Math.max(1, (maxY - minY) * PIXELS_PER_UNIT + 2 * PADDING);
  const scale = Math.max(1, fullWidth / MAX_IMAGE, fullHeight / MAX_IMAGE);
  const width = Math.ceil(fullWidth / scale);
  const height = Math.ceil(fullHeight / scale);
  return {
    width,
    height,
    scale,
    anchorX: (PADDING - minX * PIXELS_PER_UNIT) / scale,
    anchorY: (PADDING + maxY * PIXELS_PER_UNIT) / scale,
    viewWidth: (width * scale) / PIXELS_PER_UNIT,
    viewHeight: (height * scale) / PIXELS_PER_UNIT,
  };
}
