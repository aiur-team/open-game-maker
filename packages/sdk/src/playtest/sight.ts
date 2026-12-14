/**
 * Playtest sight: a game bot sees only what a player on screen sees. Cells in view from the hero's cell (a radius
 * plus wall line of sight), cached per floor, a memory of every cell seen, and the frontier of seen floor beside
 * unseen floor that exploring heads for. Pure and deterministic.
 */

/** A floor grid, row by row (`tiles[z][x]`). */
export type Tiles = ReadonlyArray<ArrayLike<number>>;

export interface Cell {
  x: number;
  z: number;
}

export interface FieldOfViewOptions {
  /** How far the hero sees, in cells. */
  radius: number;
  /** Cells this close are always in view, so the hero's own spot is never dark. Default 1.5. */
  near?: number;
  /** A tile sight passes over. Default `tile === 1`. */
  isFloor?: (tile: number) => boolean;
  /** A tile that blocks sight but shows its face when a floor cell beside it is in view. Default: not floor, not 0. */
  isWall?: (tile: number) => boolean;
}

/** The key a cell is stored under in the seen memory and the in-view set. */
export const cellKey = (x: number, z: number): string => `${x},${z}`;

const STEP = 0.2;
const CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [-0.4, -0.4],
  [0.4, -0.4],
  [-0.4, 0.4],
  [0.4, 0.4],
];
const defaultFloor = (tile: number) => tile === 1;

const gridWidth = (tiles: Tiles) => tiles.reduce((width, row) => Math.max(width, row.length), 0);

function clearLine(tiles: Tiles, isFloor: (tile: number) => boolean, from: Cell, to: Cell, target: Cell): boolean {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / STEP);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const cx = Math.round(from.x + (to.x - from.x) * t);
    const cz = Math.round(from.z + (to.z - from.z) * t);
    if (cx === target.x && cz === target.z) continue;
    if (!isFloor(tiles[cz]?.[cx] ?? 0)) return false;
  }
  return true;
}

/**
 * One byte per cell (row by row, `width = longest row`), 1 for each cell in view of a hero at (x, z): a floor cell
 * whose centre or a corner is reached by a straight line over floor within `radius`, and a wall cell beside one.
 */
export function fieldOfView(tiles: Tiles, x: number, z: number, options: FieldOfViewOptions): Uint8Array {
  const isFloor = options.isFloor ?? defaultFloor;
  const isWall = options.isWall ?? ((tile: number) => tile !== 0 && !isFloor(tile));
  const height = tiles.length;
  const width = gridWidth(tiles);
  const out = new Uint8Array(width * height);
  const reach = Math.max(options.radius, options.near ?? 1.5);
  const hx = Math.round(x);
  const hz = Math.round(z);
  const span = Math.ceil(reach);
  for (let cz = Math.max(0, hz - span); cz <= Math.min(height - 1, hz + span); cz++) {
    for (let cx = Math.max(0, hx - span); cx <= Math.min(width - 1, hx + span); cx++) {
      if (!isFloor(tiles[cz]?.[cx] ?? 0)) continue;
      const distance = Math.hypot(cx - x, cz - z);
      if (distance > reach) continue;
      const target = { x: cx, z: cz };
      if (
        distance <= (options.near ?? 1.5) ||
        CORNERS.some(([dx, dz]) => clearLine(tiles, isFloor, { x, z }, { x: cx + dx, z: cz + dz }, target))
      )
        out[cz * width + cx] = 1;
    }
  }
  // Walls show where a floor cell beside them is in view.
  const faces: number[] = [];
  for (let cz = 0; cz < height; cz++)
    for (let cx = 0; cx < width; cx++) {
      if (!isWall(tiles[cz]?.[cx] ?? 0)) continue;
      let beside = false;
      for (let dz = -1; dz <= 1 && !beside; dz++)
        for (let dx = -1; dx <= 1 && !beside; dx++) {
          const nx = cx + dx;
          const nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
          beside = isFloor(tiles[nz]?.[nx] ?? 0) && out[nz * width + nx] === 1;
        }
      if (beside) faces.push(cz * width + cx);
    }
  for (const index of faces) out[index] = 1;
  return out;
}

export interface SightOptions extends FieldOfViewOptions {
  /**
   * The game's own field of view, when it has one (so the bot sees exactly what the fog of war shows): one byte per
   * cell, row by row, non-zero in view, for a hero standing on cell (x, z). Defaults to `fieldOfView`.
   */
  view?: (tiles: Tiles, x: number, z: number) => ArrayLike<number>;
}

export interface SightView {
  /** Keys (`cellKey`) of the cells in view now. */
  cells: ReadonlySet<string>;
  /** True when the cell holding world point (x, z) is in view now. */
  inView(x: number, z: number): boolean;
}

export interface Sight {
  /** What is in view from the hero's cell; adds it to the seen memory. Cached per floor's tiles and cell. */
  look(tiles: Tiles, x: number, z: number): SightView;
  /** Every cell seen since the last `forget`. */
  readonly seen: ReadonlySet<string>;
  hasSeen(x: number, z: number): boolean;
  /** Seen floor cells with an unseen floor cell beside them (four ways): where exploring goes next. */
  frontier(tiles: Tiles): Cell[];
  /** Clears the seen memory (a new floor). */
  forget(): void;
}

/** A bot's eyes for one run. */
export function createSight(options: SightOptions): Sight {
  const isFloor = options.isFloor ?? defaultFloor;
  const view = options.view ?? ((tiles: Tiles, x: number, z: number) => fieldOfView(tiles, x, z, options));
  const cache = new WeakMap<Tiles, Map<string, ReadonlySet<string>>>();
  let seen = new Set<string>();

  function cellsFrom(tiles: Tiles, x: number, z: number): ReadonlySet<string> {
    let byCell = cache.get(tiles);
    if (!byCell) cache.set(tiles, (byCell = new Map()));
    const key = cellKey(x, z);
    const hit = byCell.get(key);
    if (hit) return hit;
    const width = gridWidth(tiles);
    const bytes = view(tiles, x, z);
    const cells = new Set<string>();
    for (let i = 0; i < bytes.length; i++) if (bytes[i]) cells.add(cellKey(i % width, Math.floor(i / width)));
    byCell.set(key, cells);
    return cells;
  }

  return {
    look(tiles, x, z) {
      const cells = cellsFrom(tiles, Math.round(x), Math.round(z));
      for (const cell of cells) seen.add(cell);
      return { cells, inView: (px, pz) => cells.has(cellKey(Math.round(px), Math.round(pz))) };
    },
    get seen() {
      return seen;
    },
    hasSeen: (x, z) => seen.has(cellKey(Math.round(x), Math.round(z))),
    frontier(tiles) {
      const floor = (x: number, z: number) => isFloor(tiles[z]?.[x] ?? 0);
      const out: Cell[] = [];
      for (const key of seen) {
        const [x = 0, z = 0] = key.split(',').map(Number);
        if (!floor(x, z)) continue;
        const open = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx = 0, dz = 0]) => floor(x + dx, z + dz) && !seen.has(cellKey(x + dx, z + dz)));
        if (open) out.push({ x, z });
      }
      return out;
    },
    forget() {
      seen = new Set();
    },
  };
}
