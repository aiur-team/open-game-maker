import { scatterFootprints, type ScatterRules } from '@gm/sdk/proc';
import type { Cell } from '@gm/sdk/nav';

import type { Turns } from './kit-placer.js';
import type { KitPlacement } from './map.js';

export interface KitDressing {
  asset: string;
  /** Cells the piece covers at turns 0, as offsets from its origin cell, including (0, 0). */
  footprint: readonly Cell[];
  /** Quarter turns the piece may face; each placement picks one by seed. Default `[0, 1, 2, 3]`. */
  turns?: readonly Turns[];
  /** Origin height in metres. Default 0. */
  z?: number;
}

/** Turns a footprint offset by quarter turns clockwise seen from above, matching `KitPlacer.footprint`. */
function turnCell({ x, y }: Cell, turns: Turns): Cell {
  switch ((((turns % 4) + 4) % 4) as 0 | 1 | 2 | 3) {
    case 0:
      return { x, y };
    case 1:
      return { x: 0 - y, y: x };
    case 2:
      return { x: 0 - x, y: 0 - y };
    case 3:
      return { x: y, y: 0 - x };
  }
}

/**
 * Seeded natural dressing for a kit map: clustered, denser along boundaries, never on avoided cells (paths, entries,
 * doors, structures) and never overlapping another piece's turned footprint. Every allowed facing of every piece is
 * one palette choice, so facings vary across the map.
 */
export function scatterKit(
  region: readonly Cell[],
  palette: readonly KitDressing[],
  density: number,
  rules: ScatterRules,
): KitPlacement[] {
  const choices = palette.flatMap((piece) =>
    (piece.turns ?? [0, 1, 2, 3]).map((turns) => {
      if (!Number.isInteger(turns)) throw new Error(`Turns must be whole quarter turns, got ${turns}`);
      return { piece, turns, footprint: piece.footprint.map((cell) => turnCell(cell, turns)) };
    }),
  );
  return scatterFootprints(region, choices, density, rules, (choice) => choice.footprint).map(({ cell, item }) => ({
    asset: item.piece.asset,
    cell: [cell.x, cell.y],
    z: item.piece.z ?? 0,
    turns: ((item.turns % 4) + 4) % 4,
  }));
}
