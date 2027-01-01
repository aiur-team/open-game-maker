import { scatterFootprints, type ScatterRules } from '@gm/sdk/proc';
import type { Cell } from '@gm/sdk/nav';

import type { Scale } from './conventions.js';

export interface PropDressing {
  /** Manifest asset id, written as the object's `asset` property. */
  asset: string;
  /** Size in cells; the origin cell is the prop's top-left. */
  w: number;
  h: number;
}

/** A Tiled object for an `objectgroup` layer, read back by `TopdownMap` (top-left at `x`, `y`; no gid). */
export interface PropObject {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  properties: { name: 'asset'; type: 'string'; value: string }[];
}

/**
 * Seeded natural dressing for a top-down map: clustered, denser along boundaries, never on avoided cells (paths,
 * entries, doors, structures) and never overlapping another prop. Returns objects for one object layer, ids from
 * `firstId`; `solidFromCards` then decides which props collide.
 */
export function scatterProps(
  region: readonly Cell[],
  palette: readonly PropDressing[],
  density: number,
  rules: ScatterRules,
  { scale, firstId = 1 }: { scale: Scale; firstId?: number },
): PropObject[] {
  const footprints = new Map(
    palette.map((prop) => {
      if (!Number.isSafeInteger(prop.w) || !Number.isSafeInteger(prop.h) || prop.w < 1 || prop.h < 1) {
        throw new Error(`prop ${prop.asset} needs a whole size of at least 1x1 cells`);
      }
      return [prop, Array.from({ length: prop.w * prop.h }, (_, i) => ({ x: i % prop.w, y: Math.floor(i / prop.w) }))];
    }),
  );
  return scatterFootprints(region, palette, density, rules, (prop) => footprints.get(prop)!).map(
    ({ cell, item }, index) => ({
      id: firstId + index,
      x: cell.x * scale,
      y: cell.y * scale,
      width: item.w * scale,
      height: item.h * scale,
      properties: [{ name: 'asset', type: 'string', value: item.asset }],
    }),
  );
}
