import { scatter, scatterFootprints, type Cell, type ScatterRules } from '../proc/index.js';

import type { AssemblyPlacement } from './assembly-map.js';
import type { TileFacing } from './grid.js';
import { gridPath } from './placement.js';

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

/** Connected stepping-stone route with deterministic per-cell variation over existing ground. */
export function variedSteppingStonePath(from: Cell, to: Cell, style: SteppingStyle): AssemblyPlacement[] {
  const route = gridPath(from, to, style.walkable);
  return scatter(route, style.palette, 1, { seed: style.seed, avoid: [], boundaries: route, boundaryDensity: 1 }).map(
    ({ cell, item }) => ({ cell, layer: 'decor', asset: item.asset, facing: item.facing, solid: false }),
  );
}
