import type { Cell } from '../nav/cell.js';
import { findPath } from '../nav/grid.js';
import { scatter, scatterFootprints, type ScatterRules } from '../proc/index.js';

import type { AssemblyPlacement } from './assembly-map.js';
import type { TileFacing } from './grid.js';

export interface DressingStyle {
  asset: string;
  facing: TileFacing;
  solid: boolean;
  /** Occupied cell offsets from the placement origin, including (0, 0). */
  footprint: readonly Cell[];
}

/** Seeded decoration placements that respect reserved path and entry cells. Solid items go on the wall layer so they collide. */
export function naturalScatter(
  region: readonly Cell[],
  palette: readonly DressingStyle[],
  density: number,
  rules: ScatterRules,
): AssemblyPlacement[] {
  return scatterFootprints(region, palette, density, rules, (item) => item.footprint).map(({ cell, item }) => ({
    cell,
    layer: item.solid ? 'wall' : 'decor',
    asset: item.asset,
    facing: item.facing,
    solid: item.solid,
  }));
}

export interface SteppingStyle {
  walkable: readonly Cell[];
  palette: readonly { asset: string; facing: TileFacing }[];
  seed: number;
}

/** The shortest way over these cells, both ends with it. */
function wayOver(from: Cell, to: Cell, walkable: readonly Cell[]): Cell[] {
  const left = Math.min(...walkable.map(({ x }) => x));
  const top = Math.min(...walkable.map(({ y }) => y));
  const width = Math.max(...walkable.map(({ x }) => x)) - left + 1;
  const height = Math.max(...walkable.map(({ y }) => y)) - top + 1;
  const grid = new Uint8Array(width * height).fill(1);
  for (const { x, y } of walkable) grid[(y - top) * width + x - left] = 0;
  const way = findPath(grid, width, height, [from.x - left, from.y - top], [to.x - left, to.y - top]);
  if (!way) throw new Error('stepping stones need walkable ends with a way between them');
  return way.map(([x, y]) => ({ x: x + left, y: y + top }));
}

/** Connected stepping-stone route with deterministic per-cell variation over existing ground. */
export function variedSteppingStonePath(from: Cell, to: Cell, style: SteppingStyle): AssemblyPlacement[] {
  const route = wayOver(from, to, style.walkable);
  return scatter(route, style.palette, 1, { seed: style.seed, avoid: [], boundaries: route, boundaryDensity: 1 }).map(
    ({ cell, item }) => ({ cell, layer: 'decor', asset: item.asset, facing: item.facing, solid: false }),
  );
}
